import { create } from "zustand";

import {
  castApi,
  normalizeCastError,
  type CastCustomState,
  type CastDevice,
  type CastError,
  type CastSessionSnapshot,
} from "../lib/cast/api";
import {
  buildQueuePreview,
  castQueueItemToMetadata,
  selectCastAudioSource,
  selectCastVideoSource,
  songToCastQueueItem,
  songToCastVideoQueueItem,
  videoToCastQueueItem,
  type CastMediaKind,
  type CastQueueItem,
} from "../lib/cast/metadata";
import { resolveMusicStream } from "../lib/musicStreamResolution";
import { resolveStreamInfo } from "../lib/streamResolution";
import { resolveOfficialVideo } from "../lib/officialVideo";
import { fisherYates } from "../lib/musicShuffle";
import { useMusicPlayerStore } from "./useMusicPlayerStore";
import { useLikesStore } from "./useLikesStore";
import { usePlayerStore } from "./usePlayerStore";
import { getSettingValue } from "./useAppSettingsStore";
import { SETTINGS } from "../lib/settings/schema";
import type { MusicAudioQuality } from "../lib/api/music";
import { musicAudioEngine } from "../lib/audio/musicAudioEngine";
import { getOfficialVideoController } from "../lib/officialVideoPlayback";
import { claimPlayback, registerPlaybackSurface } from "../lib/playbackArbiter";
import { sleepTimerTakesEnd } from "../lib/useSleepTimerDriver";
import { registerCastTransport } from "../lib/castBridge";
import { profileStorage } from "../lib/storage/profileStorage";
import {
  claimMediaSessionQuiet,
  refreshMediaSession,
  registerMediaSessionClient,
} from "../lib/mediaSessionArbiter";
import { isLocalMediaId } from "../lib/localMediaId";

export type CastRepeatMode = "none" | "one" | "all";
export type CastConnectionState = "idle" | "connecting" | "connected" | "error";
/** Which canonical player store owns the queue for the live session. */
export type CastCanonicalKind = "music" | "video";

export interface SavedCastSession {
  device: CastDevice;
  canonicalKind: CastCanonicalKind;
  mediaKind: CastMediaKind;
  savedAt: number;
}

export interface CastStoreState {
  devices: CastDevice[];
  isDiscovering: boolean;
  connectionState: CastConnectionState;
  activeDevice: CastDevice | null;
  error: CastError | null;

  mediaKind: CastMediaKind | null;
  /** The canonical store whose queue this session mirrors; null while idle. */
  canonicalKind: CastCanonicalKind | null;
  queue: CastQueueItem[];
  unshuffledQueue: CastQueueItem[] | null;
  currentIndex: number;

  playerState: string;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  isShuffle: boolean;
  repeatMode: CastRepeatMode;
  repeatModeBeforeOne: Exclude<CastRepeatMode, "one">;

  /** A session persisted across an app restart, offered for re-attach. */
  savedSession: SavedCastSession | null;

  discover: () => Promise<CastDevice[]>;
  clearError: () => void;
  startCast: (device: CastDevice, preferredKind?: CastMediaKind) => Promise<void>;
  applySnapshot: (snapshot: CastSessionSnapshot) => void;

  togglePlay: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  jumpToQueueIndex: (index: number) => Promise<void>;
  seek: (positionSeconds: number) => Promise<void>;
  setVolume: (level: number) => Promise<void>;
  toggleMute: () => Promise<void>;
  toggleShuffle: () => Promise<void>;
  cycleRepeat: () => Promise<void>;
  stopCast: () => Promise<void>;
  /** End the session without handing playback back (the player was dismissed). */
  stopAndClear: () => Promise<void>;
  /** Switch a music session between the song and its official video (the
   *  song/video toggle while casting). */
  switchMediaKind: (kind: CastMediaKind) => Promise<void>;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

const SAVED_SESSION_KEY = "flow_cast_session_v1";

function loadSavedSession(): SavedCastSession | null {
  try {
    const raw = profileStorage.getItem(SAVED_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedCastSession;
    if (!parsed?.device?.id || (parsed.canonicalKind !== "music" && parsed.canonicalKind !== "video")) return null;
    return parsed;
  } catch {
    return null;
  }
}

function persistSavedSession(session: SavedCastSession | null) {
  try {
    if (session) profileStorage.setItem(SAVED_SESSION_KEY, JSON.stringify(session));
    else profileStorage.removeItem(SAVED_SESSION_KEY);
  } catch {
    // Persistence is a re-attach convenience; the live session never depends on it.
  }
}

function buildCustomState(state: Pick<
  CastStoreState,
  "isShuffle" | "repeatMode" | "mediaKind" | "currentIndex" | "queue"
>): CastCustomState {
  return {
    shuffle: state.isShuffle,
    repeatMode: state.repeatMode,
    mediaKind: state.mediaKind ?? "audio",
    queueIndex: Math.max(0, state.currentIndex),
    queueTotal: state.queue.length,
    queuePreview: buildQueuePreview(state.queue, state.currentIndex),
  };
}

/** Break repeat-1 back to the mode active before Repeat One was chosen. */
function breakRepeatOne(
  repeatMode: CastRepeatMode,
  repeatModeBeforeOne: Exclude<CastRepeatMode, "one">,
): CastRepeatMode {
  return repeatMode === "one" ? repeatModeBeforeOne : repeatMode;
}

async function resolveCastMediaUrl(
  item: CastQueueItem,
): Promise<{ contentUrl: string; contentType: string; codec?: string; sourceKind?: string; remuxVideoUrl?: string; remuxAudioUrl?: string; mediaKindOverride?: CastMediaKind }> {
  // A local file's bytes live on this machine; the relay only proxies remote
  // media, so resolving the id through Innertube could never succeed. Say so
  // plainly instead of failing with a resolver error (audit obligation 11).
  if (isLocalMediaId(item.id)) {
    throw {
      stage: "load",
      message: "Local files can't be cast — the TV can only play streamed media.",
    } satisfies CastError;
  }
  if (item.mediaKind === "audio") {
    const rawQuality = getSettingValue(SETTINGS.MUSIC_AUDIO_QUALITY);
    const quality: MusicAudioQuality =
      rawQuality === "High" || rawQuality === "Medium" || rawQuality === "Low" ? rawQuality : "Auto";
    const info = await resolveMusicStream(item.id, quality, { codec: "aac" });
    return selectCastAudioSource(info);
  }
  let videoId = item.id;
  if (item.song && videoId === (item.song.videoId ?? item.song.id)) {
    const resolution = await resolveOfficialVideo(item.song).catch(() => null);
    if (resolution?.status === "available" && resolution.videoId) {
      videoId = resolution.videoId;
    } else if (resolution?.status === "unavailable") {
      // No official video for this track: honest audio fallback for this
      // queue item only (album-art on TV), never a silent whole-queue audio cast.
      const rawQuality = getSettingValue(SETTINGS.MUSIC_AUDIO_QUALITY);
      const quality: MusicAudioQuality =
        rawQuality === "High" || rawQuality === "Medium" || rawQuality === "Low" ? rawQuality : "Auto";
      const audioInfo = await resolveMusicStream(item.song.videoId ?? item.song.id, quality, { codec: "aac" });
      return { ...selectCastAudioSource(audioInfo), mediaKindOverride: "audio" as const };
    }
  }
  const info = await resolveStreamInfo(videoId);
  return selectCastVideoSource(info);
}

interface LocalSnapshot {
  mediaKind: CastMediaKind;
  canonicalKind: CastCanonicalKind;
  queue: CastQueueItem[];
  currentIndex: number;
  startTimeSeconds: number;
  wasPlaying: boolean;
  isShuffle: boolean;
  repeatMode: CastRepeatMode;
  repeatModeBeforeOne: Exclude<CastRepeatMode, "one">;
}

/** Whether the music store is currently presenting a song as its official video. */
function musicOfficialVideoOn(music: ReturnType<typeof useMusicPlayerStore.getState>): boolean {
  return Boolean(
    music.currentTrack &&
      ((music.videoMode && Boolean(music.officialVideoId)) ||
        (music.officialVideoAuto && music.officialVideoResolution?.status === "available") ||
        // Presentation intent across a track change: video mode with auto
        // on, the incoming track's own resolution not landed yet. Without
        // this the mirror flipped the run back to audio on every advance
        // (castfix3, Defect E).
        (music.videoMode && music.officialVideoAuto)),
  );
}

/** Map the music store's queue to cast items in its current presentation kind. */
function mapMusicQueue(music: ReturnType<typeof useMusicPlayerStore.getState>): {
  mediaKind: CastMediaKind;
  queue: CastQueueItem[];
  currentIndex: number;
} {
  const rawQueue = music.queue.length > 0 ? music.queue : music.currentTrack ? [music.currentTrack] : [];
  const idx = Math.max(
    0,
    rawQueue.findIndex((s) => (s.videoId ?? s.id) === (music.currentTrack?.videoId ?? music.currentTrack?.id)),
  );
  const currentIndex = music.currentIndex >= 0 && music.currentIndex < rawQueue.length ? music.currentIndex : idx;
  if (musicOfficialVideoOn(music)) {
    const currentOfficialId =
      music.officialVideoId ??
      (music.officialVideoResolution?.status === "available" ? music.officialVideoResolution.videoId : null);
    return {
      mediaKind: "video",
      queue: rawQueue.map((song, i) => songToCastVideoQueueItem(song, i === currentIndex ? currentOfficialId : null)),
      currentIndex,
    };
  }
  return { mediaKind: "audio", queue: rawQueue.map(songToCastQueueItem), currentIndex };
}

/** Capture active queue and position from either the music or video store. */
function snapshotLocalPlayback(preferredKind?: CastMediaKind): LocalSnapshot | null {
  const music = useMusicPlayerStore.getState();
  const video = usePlayerStore.getState();

  const pickVideo =
    preferredKind === "video"
      ? video.currentVideo !== null
      : preferredKind === "audio"
        ? false
        : video.currentVideo !== null && (video.isPlaying || !music.currentTrack);

  if (pickVideo && video.currentVideo) {
    const rawQueue = video.queue.length > 0 ? video.queue : [video.currentVideo];
    const idx = Math.max(
      0,
      rawQueue.findIndex((v) => v.id === video.currentVideo?.id),
    );
    return {
      mediaKind: "video",
      canonicalKind: "video",
      queue: rawQueue.map(videoToCastQueueItem),
      currentIndex: idx,
      startTimeSeconds: Math.max(0, video.currentTime),
      wasPlaying: video.isPlaying,
      isShuffle: video.isShuffle,
      repeatMode: video.repeatMode,
      repeatModeBeforeOne: video.repeatModeBeforeOne,
    };
  }

  if (music.currentTrack) {
    const mapped = mapMusicQueue(music);
    return {
      mediaKind: mapped.mediaKind,
      canonicalKind: "music",
      queue: mapped.queue,
      currentIndex: mapped.currentIndex,
      startTimeSeconds: Math.max(0, music.progress),
      wasPlaying: music.isPlaying,
      isShuffle: music.isShuffle,
      repeatMode: music.repeatMode,
      repeatModeBeforeOne: music.repeatModeBeforeOne,
    };
  }

  if (video.currentVideo) {
    const rawQueue = video.queue.length > 0 ? video.queue : [video.currentVideo];
    const idx = Math.max(
      0,
      rawQueue.findIndex((v) => v.id === video.currentVideo?.id),
    );
    return {
      mediaKind: "video",
      canonicalKind: "video",
      queue: rawQueue.map(videoToCastQueueItem),
      currentIndex: idx,
      startTimeSeconds: Math.max(0, video.currentTime),
      wasPlaying: video.isPlaying,
      isShuffle: video.isShuffle,
      repeatMode: video.repeatMode,
      repeatModeBeforeOne: video.repeatModeBeforeOne,
    };
  }

  return null;
}

function pauseLocalEngines() {
  // TV only while casting: pause every local engine unconditionally.
  // Official-video <video> keeps playing if only the music store flag flips,
  // which double-played audio on the Bluetooth speaker + TV.
  musicAudioEngine.pause();
  getOfficialVideoController()?.pause();
  useMusicPlayerStore.setState({ isPlaying: false });
  const video = usePlayerStore.getState();
  if (video.isPlaying) {
    video.setIsPlaying(false);
  }
}

/**
 * The store's serialized receiver loader, captured for the cast bridge:
 * canonical stores call it after setting their own queue/index, and it must
 * NOT route back through the cast store's canonical-delegating actions.
 */
let bridgeLoadIndex: ((index: number, startTimeSeconds?: number) => Promise<void>) | null = null;

/** Unregisters the cast session's OS media-session client, while connected. */
let unregisterCastMediaClient: (() => void) | null = null;

export const useCastStore = create<CastStoreState>((set, get) => {
  // Advance bookkeeping. The receiver's MEDIA_STATUS for one finished track
  // reaches applySnapshot three ways (Rust cast-status event, the CastBar 2 s
  // poll, and the load() result), and a load takes seconds to land — without
  // these guards the same FINISHED snapshot advanced the queue once per
  // delivery, burning 2–3 tracks per boundary.
  let loadInFlight = false;
  let queuedLoad: { index: number; startTimeSeconds: number; autoplay: boolean } | null = null;
  let lastAdvanceSessionId: number | null = null;
  let lastAppliedSnapshotKey: string | null = null;
  // Boundary-load recovery (founder session 2026-12-31, Defect D): a cast
  // load that fails — a remux fetch storm is the proven cause — used to
  // end the run in silence: the error was set, the receiver sat IDLE, and
  // no FINISHED would ever arrive to advance. A failed load now retries,
  // then steps past the failed item, then runs the canonical advance
  // (refill included) — bounded, and reset by any successful load.
  const LOAD_RECOVERY_MAX_ATTEMPTS = 2;
  const LOAD_RECOVERY_DELAY_MS = 2500;
  let loadRecoveryAttempts = 0;
  let loadRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
  let lastReceiverDeathSessionId: number | null = null;
  let mirrorUnsubscribe: (() => void) | null = null;
  // Resolved URLs warmed ahead of the boundary, keyed by queue-item id, so a
  // cast advance loads instantly instead of paying a cold resolve while the
  // TV sits silent (the dead-air gap).
  const prefetchedMedia = new Map<string, ReturnType<typeof resolveCastMediaUrl>>();

  const resetAdvanceBookkeeping = () => {
    lastAdvanceSessionId = null;
    lastAppliedSnapshotKey = null;
    lastReceiverDeathSessionId = null;
    loadRecoveryAttempts = 0;
    if (loadRecoveryTimer) {
      clearTimeout(loadRecoveryTimer);
      loadRecoveryTimer = null;
    }
    prefetchedMedia.clear();
  };

  /**
   * While a session is live, the OS media controls (media keys, tray, the
   * Now Playing card) belong to the cast session: its metadata, position,
   * and transport are the truth, and its actions drive the receiver. The
   * claim is quiet — the canonical player's own media-session client is
   * this same playback, and pausing it would pause the TV.
   */
  const registerCastMediaSession = () => {
    if (unregisterCastMediaClient) {
      refreshMediaSession("cast");
      return;
    }
    unregisterCastMediaClient = registerMediaSessionClient("cast", {
      metadata: () => {
        const s = get();
        const item = s.queue[s.currentIndex];
        if (!item) return null;
        return {
          title: item.title,
          artist: item.artist,
          album: item.album ?? undefined,
          artwork: item.artworkUrl ? [{ src: item.artworkUrl }] : undefined,
        };
      },
      isPlaying: () => {
        const s = get();
        return (
          s.connectionState === "connected" &&
          (s.playerState === "PLAYING" || s.playerState === "BUFFERING")
        );
      },
      position: () => {
        const s = get();
        return { position: s.currentTime, duration: s.duration };
      },
      actions: {
        play: () => {
          const s = get();
          if (s.playerState !== "PLAYING" && s.playerState !== "BUFFERING") void s.togglePlay();
        },
        pause: () => {
          const s = get();
          if (s.playerState === "PLAYING" || s.playerState === "BUFFERING") void s.togglePlay();
        },
        stop: () => {
          void get().stopCast();
        },
        nexttrack: () => {
          void get().next();
        },
        previoustrack: () => {
          void get().previous();
        },
        seekto: (details) => {
          if (typeof details.seekTime === "number") void get().seek(details.seekTime);
        },
        seekforward: (details) => {
          void get().seek(get().currentTime + (details.seekOffset ?? 10));
        },
        seekbackward: (details) => {
          void get().seek(get().currentTime - (details.seekOffset ?? 10));
        },
      },
      pause: () => {
        const s = get();
        if (s.playerState === "PLAYING" || s.playerState === "BUFFERING") void s.togglePlay();
      },
    });
    claimMediaSessionQuiet("cast");
  };

  const loadIndexNow = async (index: number, startTimeSeconds = 0, autoplay = true) => {
    const state = get();
    const item = state.queue[index];
    if (!item) return false;

    claimPlayback("cast");
    set({
      currentIndex: index,
      currentTime: startTimeSeconds,
      duration: item.durationSeconds ?? 0,
      playerState: "BUFFERING",
      isLoading: true,
      error: null,
    });

    try {
      const warmed = prefetchedMedia.get(item.id);
      if (warmed) prefetchedMedia.delete(item.id);
      const resolved = await (warmed ?? resolveCastMediaUrl(item));
      const { contentUrl, contentType, codec, sourceKind, remuxVideoUrl, remuxAudioUrl, mediaKindOverride } = resolved;
      const metadata = { ...castQueueItemToMetadata(item), ...(mediaKindOverride ? { mediaKind: mediaKindOverride } : {}) };
      const customState = buildCustomState({ ...get(), currentIndex: index });
      const snapshot = await castApi.load({
        contentUrl,
        contentType,
        codec: codec ?? null,
        sourceKind: sourceKind ?? null,
        remuxVideoUrl: remuxVideoUrl ?? null,
        remuxAudioUrl: remuxAudioUrl ?? null,
        // The remux URLs rotate a fresh UUID token on every resolve, so
        // the backend keys its remux cache on this stable per-item
        // identity instead — a later load of the same item reuses the
        // verified file instead of re-remuxing from zero (castfix3).
        remuxCacheKey: remuxVideoUrl ? `${item.id}|${codec ?? ""}` : null,
        metadata,
        startTimeSeconds,
        autoplay,
        customState,
      });
      set({ isLoading: false });
      get().applySnapshot(snapshot);
      refreshMediaSession("cast");
      if (
        autoplay &&
        snapshot.playerState === "IDLE" &&
        snapshot.idleReason !== "FINISHED" &&
        (snapshot.idleReason === "ERROR" || snapshot.idleReason == null)
      ) {
        // The receiver answered the load IDLE instead of buffering/playing
        // — the load died on arrival (founder session 2026-12-31, Defect E:
        // a video load answered IDLE, then the session silently bounced to
        // audio). Surface it honestly and let the bounded recovery retry
        // the SAME item in the SAME presentation — never a silent flip.
        if (item.mediaKind === "video") {
          set({
            error: {
              stage: "load",
              message: "The TV didn't start the video — retrying the same video.",
            },
          });
        }
        scheduleLoadRecovery(index);
        return false;
      }
      if (!autoplay) {
        // A paused handoff must stay paused even if the receiver autoplays
        // a fresh load: pause explicitly and reflect it.
        await castApi.pause().catch(() => {});
        set({ playerState: "PAUSED" });
      }
      void prefetchUpcoming();
      // A landed load heals the run: the failure streak is over.
      loadRecoveryAttempts = 0;
      if (loadRecoveryTimer) {
        clearTimeout(loadRecoveryTimer);
        loadRecoveryTimer = null;
      }
      return true;
    } catch (err) {
      set({
        error: normalizeCastError(err, "load"),
        playerState: "IDLE",
        isLoading: false,
      });
      scheduleLoadRecovery(index);
      return false;
    }
  };

  /**
   * Load lock: while one load is resolving/landing, further load requests
   * coalesce — only the latest requested index loads next, so stacked
   * advance triggers can never burn tracks in a burst.
   */
  const loadIndexOnReceiver = async (index: number, startTimeSeconds = 0, autoplay = true) => {
    if (loadInFlight) {
      queuedLoad = { index, startTimeSeconds, autoplay };
      return;
    }
    loadInFlight = true;
    try {
      let request: { index: number; startTimeSeconds: number; autoplay: boolean } | null = {
        index,
        startTimeSeconds,
        autoplay,
      };
      while (request) {
        queuedLoad = null;
        await loadIndexNow(request.index, request.startTimeSeconds, request.autoplay);
        request = queuedLoad;
      }
    } finally {
      loadInFlight = false;
    }
  };
  bridgeLoadIndex = loadIndexOnReceiver;

  /**
   * Warm the next queue item's stream URL while the current one plays, so
   * the boundary advance is a load, not a resolve-then-load. Follows the
   * canonical order (repeat-all wraps; shuffle order is the queue itself).
   */
  const prefetchUpcoming = async () => {
    const { queue, currentIndex, repeatMode, connectionState } = get();
    if (connectionState !== "connected" || queue.length === 0) return;
    const nextIndex =
      currentIndex + 1 < queue.length ? currentIndex + 1 : repeatMode === "all" ? 0 : -1;
    if (nextIndex < 0 || nextIndex === currentIndex) return;
    const item = queue[nextIndex];
    if (!item || prefetchedMedia.has(item.id) || isLocalMediaId(item.id)) return;
    const pending = resolveCastMediaUrl(item);
    pending.catch(() => {});
    prefetchedMedia.set(item.id, pending);
    // A failed warm-up must not poison the real load at the boundary.
    pending.catch(() => {
      if (prefetchedMedia.get(item.id) === pending) prefetchedMedia.delete(item.id);
    });
  };

  /**
   * The cast queue is a live mirror of the canonical store's queue: any edit
   * there (add, remove, reorder, clear, refill, shuffle, repeat) re-maps here
   * and re-syncs the receiver's preview. Loads are NOT driven from here —
   * they funnel through the canonical store's transport into the bridge.
   */
  const syncMirrorFromCanonical = () => {
    const state = get();
    if (state.connectionState !== "connected" || !state.canonicalKind) return;
    if (state.canonicalKind === "music") {
      const music = useMusicPlayerStore.getState();
      const mapped = mapMusicQueue(music);
      set({
        mediaKind: mapped.mediaKind,
        queue: mapped.queue,
        currentIndex: mapped.currentIndex,
        isShuffle: music.isShuffle,
        repeatMode: music.repeatMode,
        repeatModeBeforeOne: music.repeatModeBeforeOne,
      });
    } else {
      const video = usePlayerStore.getState();
      const rawQueue = video.queue.length > 0 ? video.queue : video.currentVideo ? [video.currentVideo] : [];
      const idx = Math.max(0, rawQueue.findIndex((v) => v.id === video.currentVideo?.id));
      set({
        mediaKind: "video",
        queue: rawQueue.map(videoToCastQueueItem),
        currentIndex: video.currentIndex >= 0 && video.currentIndex < rawQueue.length ? video.currentIndex : idx,
        isShuffle: video.isShuffle,
        repeatMode: video.repeatMode,
        repeatModeBeforeOne: video.repeatModeBeforeOne,
      });
    }
    void castApi.syncState(buildCustomState(get())).catch(() => {});
    void prefetchUpcoming();
  };

  const attachMirror = (kind: CastCanonicalKind) => {
    detachMirror();
    if (kind === "music") {
      mirrorUnsubscribe = useMusicPlayerStore.subscribe((state, prev) => {
        if (
          state.queue !== prev.queue ||
          state.currentIndex !== prev.currentIndex ||
          state.isShuffle !== prev.isShuffle ||
          state.repeatMode !== prev.repeatMode ||
          state.videoMode !== prev.videoMode ||
          state.officialVideoAuto !== prev.officialVideoAuto ||
          state.officialVideoId !== prev.officialVideoId
        ) {
          syncMirrorFromCanonical();
        }
      });
    } else {
      mirrorUnsubscribe = usePlayerStore.subscribe((state, prev) => {
        if (
          state.queue !== prev.queue ||
          state.currentIndex !== prev.currentIndex ||
          state.isShuffle !== prev.isShuffle ||
          state.repeatMode !== prev.repeatMode
        ) {
          syncMirrorFromCanonical();
        }
      });
    }
  };

  const detachMirror = () => {
    mirrorUnsubscribe?.();
    mirrorUnsubscribe = null;
  };

  /**
   * Arm the one-shot recovery for a failed load (see LOAD_RECOVERY_*).
   * The error stays visible while the timer runs; if the retry lands,
   * the success path clears both.
   */
  const scheduleLoadRecovery = (failedIndex: number) => {
    if (loadRecoveryTimer) return;
    if (loadRecoveryAttempts >= LOAD_RECOVERY_MAX_ATTEMPTS) return;
    if (get().connectionState !== "connected") return;
    loadRecoveryAttempts++;
    loadRecoveryTimer = setTimeout(() => {
      loadRecoveryTimer = null;
      void driveLoadRecovery(failedIndex);
    }, LOAD_RECOVERY_DELAY_MS);
  };

  /**
   * One recovery drive for a failed boundary load. Early drives retry the
   * failed item itself — the usual cause is a transient fetch/remux
   * storm, and neither a deliberate pick nor her repeat-one track may be
   * skipped on a first failure. The last drive steps past the item, and
   * at the queue's end runs the canonical advance, so the DJ/Genius
   * refill gets its chance before the run may end. A sleep timer that
   * claimed the boundary still wins.
   */
  const driveLoadRecovery = async (failedIndex: number) => {
    const s = get();
    if (s.connectionState !== "connected" || s.queue.length === 0 || loadInFlight) return;
    if (s.playerState === "PLAYING" || s.playerState === "BUFFERING") return;
    if (
      (s.canonicalKind === "music" || s.canonicalKind === "video") &&
      sleepTimerTakesEnd(s.canonicalKind)
    ) {
      return;
    }
    const retriesExhausted = loadRecoveryAttempts >= LOAD_RECOVERY_MAX_ATTEMPTS;
    if (s.repeatMode === "one" || !retriesExhausted) {
      await loadIndexOnReceiver(failedIndex, 0);
      return;
    }
    if (failedIndex + 1 < s.queue.length) {
      await loadIndexOnReceiver(failedIndex + 1, 0);
      return;
    }
    await advanceAfterFinish();
  };

  /**
   * One track boundary on the receiver: the canonical player advances its
   * own queue (repeat, shuffle, Genius/radio refill — the same rules as
   * local playback), and its transport funnels back here through the bridge
   * to load the next item. Without a canonical store (a session restored
   * without one), fall back to stepping the mirror itself.
   */
  const advanceAfterFinish = async () => {
    const { canonicalKind, repeatMode, currentIndex, queue } = get();
    // A sleep timer waiting on this track's end takes the boundary: the
    // driver expires (pausing every surface through the arbiter, cast
    // included) and the receiver does not advance to the next track.
    if (
      (canonicalKind === "music" || canonicalKind === "video") &&
      sleepTimerTakesEnd(canonicalKind)
    ) {
      return;
    }
    if (canonicalKind === "music") {
      useMusicPlayerStore.getState().handleEnded();
      return;
    }
    if (canonicalKind === "video") {
      usePlayerStore.getState().playNext(true);
      return;
    }
    if (repeatMode === "one") {
      await loadIndexOnReceiver(currentIndex, 0);
      return;
    }
    if (currentIndex + 1 < queue.length) {
      await loadIndexOnReceiver(currentIndex + 1, 0);
      return;
    }
    if (repeatMode === "all" && queue.length > 0) {
      await loadIndexOnReceiver(0, 0);
    }
  };

  /**
   * Hand the live session back to local playback after the session ends —
   * by the user's stop, a receiver stop, or a dropped connection. The
   * canonical queue/index are already correct (advances ran through the
   * canonical store); this only restores the position and, when asked, the
   * sound. Never replaces the queue.
   */
  const handBackToLocal = (
    canonicalKind: CastCanonicalKind | null,
    currentIndex: number,
    resume: boolean,
    positionSeconds: number,
    itemId: string | null,
  ) => {
    if (canonicalKind === "music") {
      const music = useMusicPlayerStore.getState();
      if (!music.currentTrack) return;
      if (resume) {
        void music._loadIndex(currentIndex, { resumeAt: positionSeconds, autoplay: true });
      } else {
        // Paused hand-back: mark the session restored-paused so the next
        // play reloads THIS track at THIS position instead of whatever the
        // local engine still holds from before the cast.
        useMusicPlayerStore.setState({
          progress: positionSeconds,
          isPlaying: false,
          isBuffering: false,
          restoredPaused: true,
        });
      }
      // The same item may also be open on the Watch surface (a music cast
      // presenting the song's official video): stamp the cast position
      // there too, so whichever surface she resumes from starts at the
      // cast position — never a stale local one. It stays paused; the
      // canonical store above owns the resume.
      const video = usePlayerStore.getState();
      if (itemId && video.currentVideo?.id === itemId && video.currentTime !== positionSeconds) {
        usePlayerStore.setState({ currentTime: positionSeconds });
      }
    } else if (canonicalKind === "video") {
      const video = usePlayerStore.getState();
      if (!video.currentVideo) return;
      usePlayerStore.setState({
        currentTime: positionSeconds,
        isPlaying: resume,
        pipHandoff: {
          videoId: video.currentVideo.id,
          positionSeconds,
          playing: resume,
        },
      });
      // Symmetric stamp for the music store when it holds the same song.
      const music = useMusicPlayerStore.getState();
      if (
        itemId &&
        music.currentTrack &&
        (music.currentTrack.videoId ?? music.currentTrack.id) === itemId &&
        music.progress !== positionSeconds
      ) {
        useMusicPlayerStore.setState({ progress: positionSeconds });
      }
    }
  };

  /** Shared teardown for stop / dismiss / drop: session state goes idle
   *  BEFORE any canonical store is touched, so its cast gates stand down. */
  const teardownSession = () => {
    detachMirror();
    resetAdvanceBookkeeping();
    unregisterCastMediaClient?.();
    unregisterCastMediaClient = null;
    persistSavedSession(null);
    set({
      connectionState: "idle",
      activeDevice: null,
      playerState: "IDLE",
      error: null,
      mediaKind: null,
      canonicalKind: null,
      queue: [],
      unshuffledQueue: null,
      currentIndex: 0,
      currentTime: 0,
      duration: 0,
      savedSession: null,
    });
  };

  return {
    devices: [],
    isDiscovering: false,
    connectionState: "idle",
    activeDevice: null,
    error: null,

    mediaKind: null,
    canonicalKind: null,
    queue: [],
    unshuffledQueue: null,
    currentIndex: 0,

    playerState: "IDLE",
    isLoading: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    muted: false,
    isShuffle: false,
    repeatMode: "none",
    repeatModeBeforeOne: "none",
    savedSession: loadSavedSession(),

    clearError: () => set({ error: null }),

    discover: async () => {
      set({ isDiscovering: true, error: null });
      try {
        const devices = await castApi.discover();
        set({ devices, isDiscovering: false });
        return devices;
      } catch (err) {
        set({
          isDiscovering: false,
          error: normalizeCastError(err, "discovery"),
        });
        return [];
      }
    },

    startCast: async (device, preferredKind) => {
      const current = get();
      // Re-selecting the device already casting is a no-op — never a
      // re-snapshot that would discard the live queue, position, and edits.
      if (current.connectionState === "connected" && current.activeDevice?.id === device.id) {
        return;
      }

      // Switching devices mid-session transfers the LIVE session (current
      // track, position, play state, edited queue), not the stale pre-cast
      // state of the local stores.
      if (current.connectionState === "connected" && current.activeDevice) {
        const live = {
          mediaKind: current.mediaKind ?? "audio",
          canonicalKind: current.canonicalKind,
          queue: current.queue,
          currentIndex: current.currentIndex,
          startTimeSeconds: Math.max(0, current.currentTime),
          wasPlaying: current.playerState === "PLAYING" || current.playerState === "BUFFERING",
          isShuffle: current.isShuffle,
          repeatMode: current.repeatMode,
          repeatModeBeforeOne: current.repeatModeBeforeOne,
        };
        if (live.mediaKind === "video" && !device.supportsVideo) {
          set({
            error: { stage: "load", message: `${device.name} supports audio casting only.` },
          });
          return;
        }
        try {
          await castApi.stop().catch(() => {});
          const connectedSnap = await castApi.connect(device);
          set({
            connectionState: "connected",
            activeDevice: connectedSnap.device ?? device,
            volume: connectedSnap.volume,
            muted: connectedSnap.muted,
            error: null,
          });
        } catch (err) {
          teardownSession();
          set({
            connectionState: "error",
            error: normalizeCastError(err, "connect"),
          });
          return;
        }
        claimPlayback("cast");
        registerCastMediaSession();
        if (live.canonicalKind) {
          persistSavedSession({
            device,
            canonicalKind: live.canonicalKind,
            mediaKind: live.mediaKind,
            savedAt: Date.now(),
          });
          set({ savedSession: loadSavedSession() });
        }
        await loadIndexOnReceiver(live.currentIndex, live.startTimeSeconds, live.wasPlaying);
        return;
      }

      const local = snapshotLocalPlayback(preferredKind);
      if (!local) {
        set({
          connectionState: "error",
          error: {
            stage: "load",
            message: "Start playing a track or video before casting.",
          },
        });
        return;
      }

      if (local.mediaKind === "video" && !device.supportsVideo) {
        set({
          connectionState: "error",
          error: {
            stage: "load",
            message: `${device.name} supports audio casting only.`,
          },
        });
        return;
      }

      resetAdvanceBookkeeping();
      set({
        connectionState: "connecting",
        activeDevice: device,
        error: null,
        mediaKind: local.mediaKind,
        canonicalKind: local.canonicalKind,
        queue: local.queue,
        unshuffledQueue: null,
        currentIndex: local.currentIndex,
        isShuffle: local.isShuffle,
        repeatMode: local.repeatMode,
        repeatModeBeforeOne: local.repeatModeBeforeOne,
      });

      try {
        const connectedSnap = await castApi.connect(device);
        set({
          connectionState: "connected",
          activeDevice: connectedSnap.device ?? device,
        });
        // One shared volume: the player's volume goes TO the receiver at
        // connect, and receiver-side changes write back into the canonical
        // store while connected (the setVolume action), so stopCast leaves
        // the local player at the level the TV was actually using.
        const musicState = useMusicPlayerStore.getState();
        const videoState = usePlayerStore.getState();
        const shared =
          local.canonicalKind === "music"
            ? { level: musicState.volume, muted: musicState.isMuted }
            : { level: videoState.volume, muted: videoState.muted };
        set({ volume: shared.level, muted: shared.muted });
        void castApi.setVolume(shared.level, shared.muted).catch(() => {});
      } catch (err) {
        set({
          connectionState: "error",
          activeDevice: null,
          canonicalKind: null,
          error: normalizeCastError(err, "connect"),
        });
        return;
      }

      claimPlayback("cast");
      pauseLocalEngines();
      registerCastMediaSession();
      attachMirror(local.canonicalKind);
      persistSavedSession({
        device,
        canonicalKind: local.canonicalKind,
        mediaKind: local.mediaKind,
        savedAt: Date.now(),
      });
      set({ savedSession: loadSavedSession() });
      // Play state is part of the snapshot: a paused player casts paused.
      await loadIndexOnReceiver(local.currentIndex, local.startTimeSeconds, local.wasPlaying);
    },

    applySnapshot: (snapshot) => {
      const prev = get();
      if (!snapshot.connected && prev.connectionState === "connected") {
        // Receiver-side stop or a dropped connection: hand the live queue
        // back to local playback (paused — the session's state is gone),
        // instead of leaving the local stores paused on a stale queue.
        const { canonicalKind, currentIndex, currentTime } = prev;
        const itemId = prev.queue[prev.currentIndex]?.id ?? null;
        teardownSession();
        handBackToLocal(canonicalKind, currentIndex, false, currentTime, itemId);
        return;
      }

      // The same receiver status arrives via the Rust event, the 2 s poll,
      // and the load() result: an identical consecutive snapshot must not
      // re-run side effects (the advance below).
      const snapshotKey = [
        snapshot.mediaSessionId ?? "",
        snapshot.playerState,
        snapshot.idleReason ?? "",
        snapshot.currentTime,
      ].join("|");
      const isDuplicateSnapshot = snapshotKey === lastAppliedSnapshotKey;
      lastAppliedSnapshotKey = snapshotKey;

      set({
        playerState: snapshot.playerState || prev.playerState,
        currentTime: Number.isFinite(snapshot.currentTime) ? snapshot.currentTime : prev.currentTime,
        duration:
          Number.isFinite(snapshot.duration) && snapshot.duration > 0
            ? snapshot.duration
            : prev.duration,
        volume: Number.isFinite(snapshot.volume) ? clamp01(snapshot.volume) : prev.volume,
        muted: snapshot.muted,
      });

      // Receiver-side volume changes (the TV remote) write back into the
      // canonical store: one shared volume, whichever end moved it.
      if (Number.isFinite(snapshot.volume)) {
        const level = clamp01(snapshot.volume);
        if (prev.canonicalKind === "music") {
          const music = useMusicPlayerStore.getState();
          if (music.volume !== level || music.isMuted !== snapshot.muted) {
            useMusicPlayerStore.setState({ volume: level, isMuted: snapshot.muted });
          }
        } else if (prev.canonicalKind === "video") {
          const video = usePlayerStore.getState();
          if (video.volume !== level || video.muted !== snapshot.muted) {
            usePlayerStore.setState({ volume: level, muted: snapshot.muted });
          }
        }
      }

      // Advances sync back: the canonical store always knows what is
      // actually playing, so now-playing UI, likes, menus, scrobbling, and
      // lyrics target the playing track — not a frozen pre-cast one.
      if (prev.canonicalKind === "music") {
        const patch: { progress: number; isPlaying?: boolean } = {
          progress: Number.isFinite(snapshot.currentTime) ? snapshot.currentTime : prev.currentTime,
        };
        if (snapshot.playerState === "PLAYING" || snapshot.playerState === "BUFFERING") {
          patch.isPlaying = true;
        } else if (snapshot.playerState === "PAUSED") {
          patch.isPlaying = false;
        }
        useMusicPlayerStore.setState(patch);
      } else if (prev.canonicalKind === "video") {
        usePlayerStore.setState({
          currentTime: Number.isFinite(snapshot.currentTime) ? snapshot.currentTime : prev.currentTime,
        });
      }

      // Auto-advance when the receiver finishes the current track cleanly.
      // Keyed on the media session: a FINISHED snapshot advances only for a
      // session that has never advanced before, however many times the same
      // snapshot is re-delivered while the next load is still landing.
      if (
        !isDuplicateSnapshot &&
        snapshot.connected &&
        snapshot.playerState === "IDLE" &&
        snapshot.idleReason === "FINISHED" &&
        snapshot.mediaSessionId !== lastAdvanceSessionId
      ) {
        if (snapshot.mediaSessionId != null) {
          lastAdvanceSessionId = snapshot.mediaSessionId;
        }
        void advanceAfterFinish();
      }

      // The receiver lost the stream mid-play and went IDLE with an ERROR
      // instead of finishing — the remux file it was reading was deleted
      // by a retry loop, or the relay/network hiccuped. No FINISHED will
      // ever arrive for this item, so without this the run ends in
      // silence (founder session 2026-12-31, Defect D). Reload the item
      // at the position where it died, once per media session; if the
      // reload itself fails, the load-failure recovery takes the run
      // forward. A deliberate pause/stop never looks like this (PAUSED,
      // or the session disconnects), so only a mid-play death qualifies.
      if (
        !isDuplicateSnapshot &&
        !loadInFlight &&
        snapshot.connected &&
        snapshot.playerState === "IDLE" &&
        snapshot.idleReason === "ERROR" &&
        snapshot.mediaSessionId !== lastReceiverDeathSessionId &&
        (prev.playerState === "PLAYING" || prev.playerState === "BUFFERING") &&
        prev.queue.length > 0
      ) {
        if (snapshot.mediaSessionId != null) {
          lastReceiverDeathSessionId = snapshot.mediaSessionId;
        }
        const resumeAt = Number.isFinite(snapshot.currentTime)
          ? snapshot.currentTime
          : prev.currentTime;
        if (prev.mediaKind === "video") {
          // Say so on the sender instead of letting the run quietly fall
          // back to another presentation (Defect E).
          set({
            error: {
              stage: "load",
              message: "The TV stopped the video — reloading it where it stopped.",
            },
          });
        }
        void loadIndexOnReceiver(prev.currentIndex, Math.max(0, resumeAt));
      }
    },

    togglePlay: async () => {
      const { playerState } = get();
      try {
        if (playerState === "PLAYING" || playerState === "BUFFERING") {
          await castApi.pause();
          set({ playerState: "PAUSED" });
          if (get().canonicalKind === "music") {
            useMusicPlayerStore.setState({ isPlaying: false });
          }
        } else {
          claimPlayback("cast");
          await castApi.play();
          set({ playerState: "PLAYING" });
          if (get().canonicalKind === "music") {
            useMusicPlayerStore.setState({ isPlaying: true });
          }
        }
      } catch (err) {
        set({ error: normalizeCastError(err, "load") });
      }
    },

    next: async () => {
      const { canonicalKind, queue, currentIndex, repeatMode, repeatModeBeforeOne } = get();
      if (queue.length === 0) return;
      // Queue semantics (repeat-1 break, shuffle order, DJ steering, refill)
      // belong to the canonical player; its transport funnels back here.
      if (canonicalKind === "music") {
        useMusicPlayerStore.getState().next();
        return;
      }
      if (canonicalKind === "video") {
        usePlayerStore.getState().playNext(true);
        return;
      }
      const nextRepeat = breakRepeatOne(repeatMode, repeatModeBeforeOne);
      if (nextRepeat !== repeatMode) {
        set({ repeatMode: nextRepeat });
      }
      const nextIdx =
        currentIndex + 1 < queue.length
          ? currentIndex + 1
          : nextRepeat === "all"
            ? 0
            : -1;
      if (nextIdx >= 0) {
        await loadIndexOnReceiver(nextIdx, 0);
      }
    },

    previous: async () => {
      const { canonicalKind, queue, currentIndex, currentTime, repeatMode, repeatModeBeforeOne } = get();
      if (queue.length === 0) return;
      if (canonicalKind === "music") {
        useMusicPlayerStore.getState().previous();
        return;
      }
      if (canonicalKind === "video") {
        usePlayerStore.getState().playPrevious();
        return;
      }
      if (currentTime > 3) {
        await get().seek(0);
        return;
      }
      const nextRepeat = breakRepeatOne(repeatMode, repeatModeBeforeOne);
      if (nextRepeat !== repeatMode) {
        set({ repeatMode: nextRepeat });
      }
      const prevIdx =
        currentIndex > 0
          ? currentIndex - 1
          : nextRepeat === "all"
            ? queue.length - 1
            : 0;
      await loadIndexOnReceiver(prevIdx, 0);
    },

    jumpToQueueIndex: async (index) => {
      const { canonicalKind, queue, repeatMode, repeatModeBeforeOne } = get();
      if (index < 0 || index >= queue.length) return;
      if (canonicalKind === "music") {
        await useMusicPlayerStore.getState()._loadIndex(index, { manual: true });
        return;
      }
      if (canonicalKind === "video") {
        usePlayerStore.getState().playQueueItem(index);
        return;
      }
      const nextRepeat = breakRepeatOne(repeatMode, repeatModeBeforeOne);
      if (nextRepeat !== repeatMode) {
        set({ repeatMode: nextRepeat });
      }
      await loadIndexOnReceiver(index, 0);
    },

    seek: async (positionSeconds) => {
      const clamped = Math.max(0, positionSeconds);
      set({ currentTime: clamped });
      const { canonicalKind } = get();
      if (canonicalKind === "music") {
        useMusicPlayerStore.setState({ progress: clamped });
      } else if (canonicalKind === "video") {
        usePlayerStore.setState({ currentTime: clamped });
      }
      try {
        await castApi.seek(clamped);
      } catch (err) {
        set({ error: normalizeCastError(err, "load") });
      }
    },

    setVolume: async (level) => {
      const clamped = clamp01(level);
      const muted = clamped === 0;
      set({ volume: clamped, muted });
      const { canonicalKind } = get();
      if (canonicalKind === "music") {
        useMusicPlayerStore.setState({ volume: clamped, isMuted: muted });
      } else if (canonicalKind === "video") {
        usePlayerStore.getState().setVolume(clamped);
      }
      try {
        await castApi.setVolume(clamped, muted);
      } catch (err) {
        set({ error: normalizeCastError(err, "connect") });
      }
    },

    toggleMute: async () => {
      const { volume, muted } = get();
      const nextMuted = !muted;
      set({ muted: nextMuted });
      const { canonicalKind } = get();
      if (canonicalKind === "music") {
        useMusicPlayerStore.setState({ isMuted: nextMuted });
      } else if (canonicalKind === "video") {
        usePlayerStore.getState().setMuted(nextMuted);
      }
      try {
        await castApi.setVolume(volume, nextMuted);
      } catch (err) {
        set({ error: normalizeCastError(err, "connect") });
      }
    },

    toggleShuffle: async () => {
      const { canonicalKind, isShuffle, queue, unshuffledQueue, currentIndex } = get();
      // The canonical store owns shuffle order; its change mirrors back here.
      if (canonicalKind === "music") {
        useMusicPlayerStore.getState().toggleShuffle();
        return;
      }
      if (canonicalKind === "video") {
        usePlayerStore.getState().toggleShuffle();
        return;
      }
      const currentItem = queue[currentIndex];
      if (!isShuffle) {
        const rest = queue.filter((_, idx) => idx !== currentIndex);
        const shuffled = currentItem ? [currentItem, ...fisherYates(rest)] : fisherYates(rest);
        set({
          isShuffle: true,
          unshuffledQueue: [...queue],
          queue: shuffled,
          currentIndex: 0,
        });
      } else {
        const restored = unshuffledQueue ?? queue;
        const restoredIdx = currentItem
          ? Math.max(0, restored.findIndex((item) => item.id === currentItem.id))
          : 0;
        set({
          isShuffle: false,
          unshuffledQueue: null,
          queue: restored,
          currentIndex: restoredIdx,
        });
      }
      await castApi.syncState(buildCustomState(get())).catch(() => {});
    },

    cycleRepeat: async () => {
      const { canonicalKind, repeatMode, repeatModeBeforeOne } = get();
      if (canonicalKind === "music") {
        useMusicPlayerStore.getState().cycleRepeat();
        return;
      }
      if (canonicalKind === "video") {
        usePlayerStore.getState().cycleRepeatMode();
        return;
      }
      const nextMode: CastRepeatMode =
        repeatMode === "none" ? "all" : repeatMode === "all" ? "one" : "none";
      const nextBeforeOne: Exclude<CastRepeatMode, "one"> =
        nextMode === "one"
          ? repeatMode === "one"
            ? repeatModeBeforeOne
            : repeatMode
          : nextMode;

      set({ repeatMode: nextMode, repeatModeBeforeOne: nextBeforeOne });
      await castApi.syncState(buildCustomState(get())).catch(() => {});
    },

    switchMediaKind: async (kind) => {
      const state = get();
      if (state.connectionState !== "connected" || state.canonicalKind !== "music") return;
      if (state.mediaKind === kind) return;
      // The mirror rebuild re-maps the queue in the new kind (official-video
      // items for video, plain songs for audio); reload the current index so
      // the TV follows the toggle. The position carries in BOTH directions —
      // a presentation flip must never restart the track (castfix3,
      // Defect E; this replaces the old by-design restart-at-0 for video).
      const music = useMusicPlayerStore.getState();
      if (kind === "video") {
        const track = music.currentTrack;
        if (!track) return;
        const resolution = await resolveOfficialVideo(track).catch(() => null);
        if (resolution?.status !== "available" || !resolution.videoId) {
          set({
            error: {
              stage: "load",
              message: "No official video for this track — the TV keeps the audio.",
            },
          });
          return;
        }
        // This path resolves the pair itself and setStates the music store
        // directly, bypassing setOfficialVideoResolution — teach the likes
        // store the pair here too, so the like follows the song on cast too.
        void useLikesStore.getState().noteTrackPair(track.videoId ?? track.id, resolution.videoId);
        useMusicPlayerStore.setState({
          videoMode: true,
          officialVideoAuto: true,
          officialVideoId: resolution.videoId,
          officialVideoResolution: resolution,
        });
        await loadIndexOnReceiver(get().currentIndex, Math.max(0, get().currentTime));
      } else {
        useMusicPlayerStore.setState({
          videoMode: false,
          officialVideoAuto: false,
          officialVideoId: null,
        });
        await loadIndexOnReceiver(get().currentIndex, Math.max(0, get().currentTime));
      }
    },

    stopCast: async () => {
      if (get().isLoading) return; // stop queued during remux/load would fire after LOAD and revoke relay before TV fetches
      const { canonicalKind, currentIndex } = get();
      const itemId = get().queue[currentIndex]?.id ?? null;

      let resumePosition = get().currentTime;
      let shouldResume = get().playerState === "PLAYING" || get().playerState === "BUFFERING";
      try {
        const stopRes = await castApi.stop();
        if (Number.isFinite(stopRes.lastPositionSeconds) && stopRes.lastPositionSeconds > 0) {
          resumePosition = stopRes.lastPositionSeconds;
        }
        shouldResume = stopRes.wasPlaying || shouldResume;
      } catch {
        // Always clean up local cast state even if the remote device already dropped.
      }

      teardownSession();
      handBackToLocal(canonicalKind, currentIndex, shouldResume, resumePosition, itemId);
    },

    stopAndClear: async () => {
      if (get().connectionState !== "connected" && get().connectionState !== "connecting") return;
      try {
        await castApi.stop();
      } catch {
        // The local teardown proceeds regardless.
      }
      teardownSession();
      // The caller owns the local teardown (dismiss): just stand the
      // canonical stores down so nothing local keeps a playing flag.
      useMusicPlayerStore.setState({ isPlaying: false });
      const video = usePlayerStore.getState();
      if (video.isPlaying) video.setIsPlaying(false);
    },
  };
});

// The cast session is a surface of the one player: another surface's claim
// pauses the receiver, and the bridge lets the canonical stores drive it.
registerPlaybackSurface("cast", {
  pause: () => {
    const state = useCastStore.getState();
    if (state.connectionState !== "connected") return;
    void castApi.pause().catch(() => {});
    useCastStore.setState({ playerState: "PAUSED" });
    if (state.canonicalKind === "music") {
      useMusicPlayerStore.setState({ isPlaying: false });
    }
  },
  isPlaying: () => {
    const state = useCastStore.getState();
    return (
      state.connectionState === "connected" &&
      (state.playerState === "PLAYING" || state.playerState === "BUFFERING")
    );
  },
});

registerCastTransport({
  isConnected: () => {
    const s = useCastStore.getState();
    return s.connectionState === "connected" || s.connectionState === "connecting";
  },
  mediaKind: () => useCastStore.getState().mediaKind,
  canonicalKind: () => useCastStore.getState().canonicalKind,
  currentItemId: () => {
    const s = useCastStore.getState();
    return s.queue[s.currentIndex]?.id ?? null;
  },
  loadIndex: async (index, startTimeSeconds = 0) => {
    // Canonical stores call this AFTER setting their own queue/index; the
    // mirror already holds the item. Load it on the receiver directly —
    // never through the cast store's canonical-delegating actions.
    const state = useCastStore.getState();
    if (state.connectionState !== "connected" || !bridgeLoadIndex) return;
    await bridgeLoadIndex(index, startTimeSeconds);
  },
  reloadCurrent: async () => {
    const state = useCastStore.getState();
    if (state.connectionState !== "connected" || !bridgeLoadIndex) return;
    await bridgeLoadIndex(state.currentIndex, 0);
  },
  play: async () => {
    const state = useCastStore.getState();
    if (state.playerState !== "PLAYING" && state.playerState !== "BUFFERING") {
      await state.togglePlay();
    }
  },
  pause: async () => {
    const state = useCastStore.getState();
    if (state.playerState === "PLAYING" || state.playerState === "BUFFERING") {
      await state.togglePlay();
    }
  },
  seek: (seconds) => useCastStore.getState().seek(seconds),
  setVolume: (level) => useCastStore.getState().setVolume(level),
  toggleMute: () => useCastStore.getState().toggleMute(),
  setMediaKind: (kind) => useCastStore.getState().switchMediaKind(kind),
  stopAndClear: () => useCastStore.getState().stopAndClear(),
});
