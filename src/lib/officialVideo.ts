import type { SongItem, YTItem } from "../types/music";
import { searchMusicTyped } from "./api/music";
import { getString } from "./i18n/index";
import { isLocalMediaId } from "./localMediaId";
import {
  foldForSearch,
  isOfficialVideoOf,
  isTopicArtist,
  musicArtistKey,
  musicTitleKey,
  pickOfficialVideo,
} from "./musicVideoMatching";

export type OfficialVideoUnavailableReason =
  | "local_track"
  | "podcast"
  | "lyric_video_only"
  | "audio_only"
  | "alternate_version_only"
  | "unofficial_upload_only"
  | "not_found"
  | "lookup_failed";

export type OfficialVideoResolution =
  | { status: "checking"; videoId: null; video: null; reason: null }
  | { status: "available"; videoId: string; video: SongItem; reason: null }
  | { status: "unavailable"; videoId: null; video: null; reason: OfficialVideoUnavailableReason };

const OFFICIAL_VIDEO_TYPE = "MUSIC_VIDEO_TYPE_OMV";
const AUDIO_TRACK_TYPE = "MUSIC_VIDEO_TYPE_ATV";
const PODCAST_TYPE = "MUSIC_VIDEO_TYPE_PODCAST_EPISODE";
const NON_WORD = /[^\p{L}\p{N}]+/gu;

const LYRIC_WORDS = ["lyric", "lyrics"];
const AUDIO_WORDS = ["audio", "audio only", "visualizer", "visualiser", "art track", "pseudo video", "static video"];
const ALTERNATE_WORDS = [
  "live", "remix", "cover", "karaoke", "instrumental", "sped up", "slowed", "reverb", "acoustic",
  "teaser", "trailer", "nightcore", "extended", "behind the scenes",
];

const isSong = (item: YTItem): item is Extract<YTItem, { type: "song" }> => item.type === "song";
const trackIdOf = (track: SongItem): string => track.videoId ?? track.id;
const hasWord = (word: string, title: string) =>
  ` ${foldForSearch(title).replace(NON_WORD, " ")} `.includes(` ${word} `);

function sameArtist(song: SongItem, candidate: SongItem): boolean {
  const ids = new Set(song.artists.map((a) => a.id).filter((id): id is string => Boolean(id)));
  if (candidate.artists.some((a) => a.id && ids.has(a.id))) return true;
  const names = new Set(song.artists.map((a) => musicArtistKey(a.name)));
  return candidate.artists.some((a) => names.has(musicArtistKey(a.name)));
}

/**
 * Classifies why a candidate video title/metadata is NOT a genuine official music video.
 * Returns null if the metadata does not disqualify it.
 */
export function disqualifyOfficialVideoReason(
  candidate: SongItem,
  referenceTitle?: string,
): Exclude<OfficialVideoUnavailableReason, "local_track" | "podcast" | "not_found" | "lookup_failed"> | null {
  const ref = referenceTitle ?? "";
  if (LYRIC_WORDS.some((word) => hasWord(word, candidate.title) && (!ref || !hasWord(word, ref)))) {
    return "lyric_video_only";
  }
  if (
    candidate.musicVideoType === AUDIO_TRACK_TYPE ||
    isTopicArtist(candidate) ||
    AUDIO_WORDS.some((word) => hasWord(word, candidate.title) && (!ref || !hasWord(word, ref)))
  ) {
    return "audio_only";
  }
  if (ALTERNATE_WORDS.some((word) => hasWord(word, candidate.title) && (!ref || !hasWord(word, ref)))) {
    return "alternate_version_only";
  }
  if (candidate.musicVideoType !== OFFICIAL_VIDEO_TYPE) {
    return "unofficial_upload_only";
  }
  return null;
}

export type OwnTrackCheck =
  | { kind: "available"; videoId: string; video: SongItem }
  | { kind: "unavailable"; reason: OfficialVideoUnavailableReason }
  | { kind: "needs_lookup"; fallbackReason: OfficialVideoUnavailableReason | null };

/**
 * Fast synchronous metadata check on the track itself before hitting YouTube Music search.
 * Only treats a track as an official MV if its metadata explicitly says OMV AND it is not
 * a lyric video, audio/visualizer upload, Topic art track, or alternate version.
 */
export function classifyTrackOwnOfficialVideo(track: SongItem): OwnTrackCheck {
  const id = trackIdOf(track);
  if (!id || isLocalMediaId(id)) {
    return { kind: "unavailable", reason: "local_track" };
  }
  if (track.musicVideoType === PODCAST_TYPE) {
    return { kind: "unavailable", reason: "podcast" };
  }
  if (track.musicVideoType === OFFICIAL_VIDEO_TYPE) {
    const disqualified = disqualifyOfficialVideoReason(track);
    if (!disqualified) {
      return { kind: "available", videoId: id, video: track };
    }
    return { kind: "needs_lookup", fallbackReason: disqualified };
  }
  return { kind: "needs_lookup", fallbackReason: null };
}

/**
 * Evaluates video-search candidates for a song.
 * Returns `available` ONLY when a genuine OFFICIAL MV is reliably matched;
 * otherwise returns `unavailable` with the most specific honest reason why.
 */
export function resolveOfficialVideoFromCandidates(
  song: SongItem,
  candidates: SongItem[],
  fallbackReason: OfficialVideoUnavailableReason | null = null,
): OfficialVideoResolution {
  const match = pickOfficialVideo(song, candidates);
  if (match) {
    const id = trackIdOf(match);
    if (id) {
      return { status: "available", videoId: id, video: match, reason: null };
    }
  }

  const names = song.artists.map((a) => a.name);
  const targetTitle = musicTitleKey(song.title, names);
  const sameSongCandidates = candidates.filter(
    (candidate) =>
      sameArtist(song, candidate) &&
      musicTitleKey(candidate.title, names) === targetTitle &&
      !isOfficialVideoOf(song, candidate),
  );

  const reasons = new Set<OfficialVideoUnavailableReason>();
  for (const candidate of sameSongCandidates) {
    const reason = disqualifyOfficialVideoReason(candidate, song.title);
    if (reason) reasons.add(reason);
  }
  if (fallbackReason) reasons.add(fallbackReason);

  const orderedPriority: OfficialVideoUnavailableReason[] = [
    "lyric_video_only",
    "audio_only",
    "alternate_version_only",
    "unofficial_upload_only",
  ];
  for (const candidateReason of orderedPriority) {
    if (reasons.has(candidateReason)) {
      return { status: "unavailable", videoId: null, video: null, reason: candidateReason };
    }
  }

  return { status: "unavailable", videoId: null, video: null, reason: "not_found" };
}

export function officialVideoUnavailableReasonText(reason: OfficialVideoUnavailableReason): string {
  switch (reason) {
    case "local_track":
      return getString("official_video_reason_local");
    case "podcast":
      return getString("official_video_reason_podcast");
    case "lyric_video_only":
      return getString("official_video_reason_lyric_only");
    case "audio_only":
      return getString("official_video_reason_audio_only");
    case "alternate_version_only":
      return getString("official_video_reason_alternate_only");
    case "unofficial_upload_only":
      return getString("official_video_reason_unofficial_only");
    case "lookup_failed":
      return getString("official_video_reason_lookup_failed");
    case "not_found":
    default:
      return getString("official_video_reason_not_found");
  }
}

const MAX_CACHE_ENTRIES = 200;
const resolutionCache = new Map<string, OfficialVideoResolution>();
const inFlight = new Map<string, Promise<OfficialVideoResolution>>();

function writeCache(key: string, value: OfficialVideoResolution): void {
  resolutionCache.set(key, value);
  while (resolutionCache.size > MAX_CACHE_ENTRIES) {
    const oldest = resolutionCache.keys().next().value;
    if (oldest === undefined) break;
    resolutionCache.delete(oldest);
  }
}

export function readCachedOfficialVideo(track: SongItem): OfficialVideoResolution | null {
  const own = classifyTrackOwnOfficialVideo(track);
  if (own.kind === "available") {
    return { status: "available", videoId: own.videoId, video: own.video, reason: null };
  }
  if (own.kind === "unavailable") {
    return { status: "unavailable", videoId: null, video: null, reason: own.reason };
  }
  return resolutionCache.get(trackIdOf(track)) ?? null;
}

export async function resolveOfficialVideo(track: SongItem): Promise<OfficialVideoResolution> {
  const own = classifyTrackOwnOfficialVideo(track);
  if (own.kind === "available") {
    return { status: "available", videoId: own.videoId, video: own.video, reason: null };
  }
  if (own.kind === "unavailable") {
    return { status: "unavailable", videoId: null, video: null, reason: own.reason };
  }

  const key = trackIdOf(track);
  const cached = resolutionCache.get(key);
  if (cached) return cached;

  const existing = inFlight.get(key);
  if (existing) return existing;

  const artist = track.artists[0]?.name ?? "";
  const query = `${artist} ${track.title}`.trim();
  const request = searchMusicTyped(query, "videos")
    .then((response) => {
      const candidates = response.sections.flatMap((section) => section.items).filter(isSong);
      const resolved = resolveOfficialVideoFromCandidates(track, candidates, own.fallbackReason);
      writeCache(key, resolved);
      return resolved;
    })
    .catch((): OfficialVideoResolution => ({
      status: "unavailable",
      videoId: null,
      video: null,
      reason: "lookup_failed",
    }))
    .finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    });

  inFlight.set(key, request);
  return request;
}

export function clearOfficialVideoCache(): void {
  resolutionCache.clear();
  inFlight.clear();
}
