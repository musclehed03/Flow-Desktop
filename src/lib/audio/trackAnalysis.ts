/**
 * Brain-fed track transitions (Designer Core-Engine™ Step D): the
 * frontend half of the producer that populates `SongItem.transition`.
 *
 * The Rust service (`services/track_analysis.rs`) runs the Deviant
 * NomosLock™ brain over PCM the app already has and answers with the
 * measured transition — or abstains. This module owns the two feed
 * routes and the per-track cache:
 *
 * 1. **Downloads / local media** — the on-disk copy is decoded with
 *    WebAudio (`OfflineAudioContext.decodeAudioData` over the same
 *    loopback URL playback uses) and fed whole-track. Results persist
 *    per profile, abstentions included: a track is analyzed once, not
 *    once per play.
 * 2. **Streams** — while a track plays through the native tap, a copy
 *    of the tap PCM feeds a streaming session; when the track changes,
 *    the session finishes and whatever the brain locked from what was
 *    actually heard is cached for this process only (a partial listen
 *    is not a durable fact about the track).
 *
 * Everything here is fire-and-forget by design: analysis is lazy,
 * asynchronous, and failure-silent. A track whose analysis is pending,
 * failed, or abstained keeps `transition` unset and gets the plain
 * timed fade it has always had — playback never waits on the brain.
 */
import { getOfflineStream } from "../api/downloads";
import { invokeBackend } from "../api/errors";
import { getLocalStream } from "../api/localMedia";
import { isLocalMediaId } from "../localMediaId";
import { profileStorage } from "../storage/profileStorage";
import type { SongItem } from "../../types/music";
import type { TempoMetadata } from "./crossfade";

/** A finished analysis: the measured transition, or `null` when the brain abstained. */
export type TransitionResult = TempoMetadata | null;

interface TrackAnalysisResult {
  transition: TempoMetadata | null;
}

interface TrackAnalysisCached {
  analyzed: boolean;
  transition: TempoMetadata | null;
}

const PERSIST_KEY = "flow_track_transitions";
/** Persisted entries are small (a BPM and a key); the cap only bounds growth. */
const PERSIST_CAPACITY = 500;
/** Interleaved frames per feed chunk on the decode route. */
const FEED_FRAMES = 16_384;

const memoryCache = new Map<string, TransitionResult>();
const inFlight = new Map<string, Promise<TransitionResult>>();
const listeners = new Set<(videoId: string, result: TransitionResult) => void>();

let persistedCache: Map<string, TransitionResult> | null = null;

function loadPersisted(): Map<string, TransitionResult> {
  if (persistedCache) return persistedCache;
  persistedCache = new Map();
  try {
    const raw = profileStorage.getItem(PERSIST_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, TransitionResult>;
      for (const [id, value] of Object.entries(parsed)) {
        if (value === null || (typeof value === "object" && value !== null)) {
          persistedCache.set(id, value);
        }
      }
    }
  } catch {
    // A corrupt cache is just an empty cache; analysis re-runs lazily.
  }
  return persistedCache;
}

function persist(videoId: string, result: TransitionResult): void {
  const cache = loadPersisted();
  cache.delete(videoId);
  cache.set(videoId, result);
  while (cache.size > PERSIST_CAPACITY) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  try {
    profileStorage.setItem(PERSIST_KEY, JSON.stringify(Object.fromEntries(cache)));
  } catch {
    // Persistence is an optimization; the in-memory cache still holds it.
  }
}

function resolve(videoId: string, result: TransitionResult, durable: boolean): void {
  memoryCache.set(videoId, result);
  if (durable) persist(videoId, result);
  for (const listener of listeners) listener(videoId, result);
}

/** Subscribe to finished analyses (the player store patches queue items with these). */
export function onTrackTransitionResolved(
  listener: (videoId: string, result: TransitionResult) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The cached answer for a track: a transition, `null` for a known
 * abstention, or `undefined` when the track has not been analyzed.
 */
export function cachedTransition(videoId: string): TransitionResult | undefined {
  if (memoryCache.has(videoId)) return memoryCache.get(videoId);
  const persisted = loadPersisted();
  if (persisted.has(videoId)) {
    const result = persisted.get(videoId) ?? null;
    memoryCache.set(videoId, result);
    return result;
  }
  return undefined;
}

/** Attach the cached transition to a queue item, when one is known. */
export function attachCachedTransition(track: SongItem): SongItem {
  if (track.transition) return track;
  const cached = cachedTransition(track.videoId ?? track.id);
  return cached ? { ...track, transition: cached } : track;
}

// --- Backend session client -------------------------------------------------

function beginAnalysis(trackId: string, mode: "full" | "stream"): Promise<void> {
  return invokeBackend<void>("track_analysis_begin", { trackId, mode });
}

function feedAnalysis(trackId: string, pcm: Uint8Array, sampleRate: number, channels: number): Promise<void> {
  return invokeBackend<void>("track_analysis_feed", { trackId, pcm, sampleRate, channels });
}

async function finishAnalysis(trackId: string): Promise<TransitionResult> {
  const result = await invokeBackend<TrackAnalysisResult>("track_analysis_finish", { trackId });
  return result.transition ?? null;
}

function cancelAnalysis(trackId: string): void {
  void invokeBackend<void>("track_analysis_cancel", { trackId }).catch(() => {});
}

/** Interleaved f32 samples → the little-endian byte shape the backend feed takes. */
function samplesToBytes(samples: Float32Array): Uint8Array {
  return new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
}

// --- Route 1: downloads / local media (whole-track decode) ------------------

async function decodeTrackPcm(videoId: string): Promise<AudioBuffer> {
  const url = isLocalMediaId(videoId)
    ? (await getLocalStream(videoId)).url
    : (await getOfflineStream(videoId, "music")).url;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`track fetch failed: ${response.status}`);
  const bytes = await response.arrayBuffer();
  const context = new OfflineAudioContext(1, 1, 44_100);
  return context.decodeAudioData(bytes);
}

async function analyzeDownloaded(videoId: string): Promise<TransitionResult> {
  const buffer = await decodeTrackPcm(videoId);
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const channelData: Float32Array[] = [];
  for (let channel = 0; channel < channels; channel++) {
    channelData.push(buffer.getChannelData(channel));
  }
  await beginAnalysis(videoId, "full");
  try {
    for (let start = 0; start < frames; start += FEED_FRAMES) {
      const count = Math.min(FEED_FRAMES, frames - start);
      const interleaved = new Float32Array(count * channels);
      for (let channel = 0; channel < channels; channel++) {
        const data = channelData[channel]!;
        for (let frame = 0; frame < count; frame++) {
          interleaved[frame * channels + channel] = data[start + frame]!;
        }
      }
      await feedAnalysis(videoId, samplesToBytes(interleaved), buffer.sampleRate, channels);
    }
    return await finishAnalysis(videoId);
  } catch (error) {
    cancelAnalysis(videoId);
    throw error;
  }
}

/**
 * Analyze a downloaded or local-media track (route 1), once. Concurrent
 * and repeat calls share the cached answer; the brain's abstention is
 * cached too. Playback never waits on this — callers fire and forget,
 * and {@link onTrackTransitionResolved} delivers the answer.
 */
export function requestDownloadTransition(videoId: string): Promise<TransitionResult> {
  const cached = cachedTransition(videoId);
  if (cached !== undefined) return Promise.resolve(cached);
  const existing = inFlight.get(videoId);
  if (existing) return existing;
  const request = analyzeDownloaded(videoId)
    .then((result) => {
      resolve(videoId, result, true);
      return result;
    })
    .catch(() => {
      // A decode/feed failure is not an abstention: leave the track
      // uncached so a later play can retry, and report no transition.
      return null;
    })
    .finally(() => {
      inFlight.delete(videoId);
    });
  inFlight.set(videoId, request);
  return request;
}

// --- Route 2: streams (tap-fed while playing) -------------------------------

interface StreamSession {
  trackId: string;
  /** Set once the backend session is open; feeds before that are dropped. */
  ready: Promise<void>;
  failed: boolean;
}

let streamSession: StreamSession | null = null;

function finishStreamSession(session: StreamSession): void {
  void session.ready
    .then(() => finishAnalysis(session.trackId))
    .then((result) => {
      // Streaming answers describe what was heard this play; they are
      // cached for the process, never persisted.
      if (cachedTransition(session.trackId) === undefined) {
        resolve(session.trackId, result, false);
      }
    })
    .catch(() => {
      // A stream analysis that fails leaves the track uncached.
    });
}

/**
 * Point the streaming route at a track (the store calls this as the
 * current track changes). The previous track's session finishes with
 * whatever the brain locked from what was heard; a track with a known
 * answer gets no new session.
 */
export function setStreamAnalysisTrack(videoId: string | null): void {
  if (streamSession && streamSession.trackId === videoId) return;
  if (streamSession) {
    finishStreamSession(streamSession);
    streamSession = null;
  }
  if (!videoId || cachedTransition(videoId) !== undefined) return;
  const session: StreamSession = {
    trackId: videoId,
    ready: beginAnalysis(videoId, "stream"),
    failed: false,
  };
  session.ready.catch(() => {
    session.failed = true;
  });
  streamSession = session;
}

/**
 * Feed one tap PCM chunk (interleaved f32, from `MusicAudioEngine`'s
 * native tap) into the streaming session. Fire-and-forget: a feed that
 * fails marks the session dead and drops its answer rather than ever
 * disturbing playback.
 */
export function feedStreamAnalysisPcm(samples: Float32Array, sampleRate: number, channels: number): void {
  const session = streamSession;
  if (!session || session.failed) return;
  const bytes = samplesToBytes(samples);
  void session.ready
    .then(() => feedAnalysis(session.trackId, bytes, sampleRate, channels))
    .catch(() => {
      session.failed = true;
      cancelAnalysis(session.trackId);
    });
}

/** The backend's own cached answer, for callers that prefer it to the local caches. */
export async function backendCachedTransition(videoId: string): Promise<TransitionResult | undefined> {
  const cached = await invokeBackend<TrackAnalysisCached>("track_analysis_cached", { trackId: videoId });
  return cached.analyzed ? (cached.transition ?? null) : undefined;
}
