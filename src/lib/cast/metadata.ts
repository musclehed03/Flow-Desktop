import type { MusicStreamInfo, SongItem } from "../../types/music";
import type { StreamInfo, VideoSummary } from "../../types/video";
import { upgradeMusicImageUrl, youtubeThumbnailUrl } from "../thumbnails";

export type CastMediaKind = "audio" | "video";

export interface CastMediaMetadata {
  title: string;
  artist: string;
  album: string | null;
  artworkUrl: string | null;
  mediaKind: CastMediaKind;
  durationSeconds: number | null;
}

export interface CastQueueItem {
  id: string;
  mediaKind: CastMediaKind;
  title: string;
  artist: string;
  album: string | null;
  artworkUrl: string | null;
  durationSeconds: number | null;
  song?: SongItem;
  video?: VideoSummary;
}

export interface CastQueuePreviewItem {
  id: string;
  title: string;
  artist: string;
  artworkUrl: string | null;
  isCurrent: boolean;
}

const FALLBACK_TITLE = "Untitled Track";
const FALLBACK_VIDEO_TITLE = "Untitled Video";
const FALLBACK_ARTIST = "Unknown Artist";
const FALLBACK_CHANNEL = "Unknown Channel";

function cleanText(value: string | null | undefined, fallback: string): string {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : fallback;
}

/**
 * Map a music track to rich Cast metadata. Always guarantees non-empty title
 * and artist so the receiver never displays a bare app-name / line-in screen.
 */
export function mapSongToCastMetadata(song: SongItem): CastMediaMetadata {
  const artistNames = song.artists
    .map((a) => a.name.trim())
    .filter((name) => name.length > 0)
    .join(", ");
  const artworkRaw = song.thumbnail?.trim()
    ? upgradeMusicImageUrl(song.thumbnail)
    : song.videoId
      ? youtubeThumbnailUrl(song.videoId)
      : null;

  return {
    title: cleanText(song.title, FALLBACK_TITLE),
    artist: cleanText(artistNames, FALLBACK_ARTIST),
    album: song.album?.name?.trim() ? song.album.name.trim() : null,
    artworkUrl: artworkRaw ?? null,
    mediaKind: "audio",
    durationSeconds:
      typeof song.duration === "number" && Number.isFinite(song.duration) && song.duration > 0
        ? song.duration
        : null,
  };
}

/**
 * Map a video summary to rich Cast metadata. Always guarantees non-empty title
 * and channel/artist metadata.
 */
export function mapVideoToCastMetadata(video: VideoSummary): CastMediaMetadata {
  const artworkUrl = video.thumbnailUrl?.trim()
    ? video.thumbnailUrl.trim()
    : video.id
      ? youtubeThumbnailUrl(video.id)
      : null;

  return {
    title: cleanText(video.title, FALLBACK_VIDEO_TITLE),
    artist: cleanText(video.channelName || video.artistName, FALLBACK_CHANNEL),
    album: null,
    artworkUrl,
    mediaKind: "video",
    durationSeconds:
      typeof video.durationSeconds === "number" &&
      Number.isFinite(video.durationSeconds) &&
      video.durationSeconds > 0
        ? video.durationSeconds
        : null,
  };
}

export function songToCastQueueItem(song: SongItem): CastQueueItem {
  const meta = mapSongToCastMetadata(song);
  return {
    id: song.videoId ?? song.id,
    mediaKind: "audio",
    title: meta.title,
    artist: meta.artist,
    album: meta.album,
    artworkUrl: meta.artworkUrl,
    durationSeconds: meta.durationSeconds,
    song,
  };
}

/** Music track cast as VIDEO because Official Video is on: id is the
 * official-video id when known, else the song id (resolved at load time). */
export function songToCastVideoQueueItem(song: SongItem, officialVideoId?: string | null): CastQueueItem {
  const meta = mapSongToCastMetadata(song);
  return {
    id: officialVideoId?.trim() ? officialVideoId : (song.videoId ?? song.id),
    mediaKind: "video",
    title: meta.title,
    artist: meta.artist,
    album: meta.album,
    artworkUrl: meta.artworkUrl,
    durationSeconds: meta.durationSeconds,
    song,
  };
}

export function videoToCastQueueItem(video: VideoSummary): CastQueueItem {
  const meta = mapVideoToCastMetadata(video);
  return {
    id: video.id,
    mediaKind: "video",
    title: meta.title,
    artist: meta.artist,
    album: null,
    artworkUrl: meta.artworkUrl,
    durationSeconds: meta.durationSeconds,
    video,
  };
}

export function castQueueItemToMetadata(item: CastQueueItem): CastMediaMetadata {
  if (item.song) return { ...mapSongToCastMetadata(item.song), mediaKind: item.mediaKind };
  if (item.video) return mapVideoToCastMetadata(item.video);
  return {
    title: cleanText(item.title, item.mediaKind === "video" ? FALLBACK_VIDEO_TITLE : FALLBACK_TITLE),
    artist: cleanText(item.artist, item.mediaKind === "video" ? FALLBACK_CHANNEL : FALLBACK_ARTIST),
    album: item.album,
    artworkUrl: item.artworkUrl,
    mediaKind: item.mediaKind,
    durationSeconds: item.durationSeconds,
  };
}

/** Pick the most Chromecast-compatible content URL and MIME type from a resolved video stream.
 * 2nd-gen Chromecast decodes H.264 (avc1) + AAC (mp4a) only — AV1/VP9/Opus
 * progressive MP4 loads then dies with CAF Playback error 905 at 0:00
 * (live Bedroom failure 2026-12-15, beta7.1). So: muxed avc1+mp4a variant
 * first (highest ≤1080p), then HLS (avc1/mp4a segments), then any muxed
 * avc1 variant. Never send a known-incompatible codec; fail staged with the
 * codecs we actually saw instead of a silent 905 on the TV. */
export interface CastVideoSource {
  contentUrl: string;
  contentType: string;
  /** e.g. "avc1+mp4a" / "hls" — logged by the sender, never a URL. */
  codec: string;
  sourceKind: "progressive-mp4" | "hls" | "legacy-progressive" | "remux-mp4";
  /** Loopback URLs for relay-side ffmpeg remux (avc1 video + any audio -> AAC HLS). */
  remuxVideoUrl?: string;
  remuxAudioUrl?: string;
}

export function selectCastVideoSource(info: StreamInfo): CastVideoSource {
  const variants = (info.variants ?? []).filter((v) => v.localUrl?.trim() && v.isPlayable !== false);
  const mime = (v: (typeof variants)[number]) => (v.mimeType ?? "").toLowerCase();
  const muxed = variants.filter((v) => v.hasAudio && !v.isVideoOnly);
  const byHeightDesc = [...muxed].sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
  const h264Aac = byHeightDesc.filter(
    (v) => mime(v).includes("avc1") && mime(v).includes("mp4a") && (v.height ?? 0) <= 1080 && ((v.height ?? 0) <= 720 || (v.fps ?? 30) <= 30),
  );
  const pick = h264Aac[0] ?? byHeightDesc.find((v) => mime(v).includes("avc1"));
  if (pick) {
    // Muxed avc1+mp4a progressive MP4 always beats HLS: the Bedroom
    // Chromecast fetched the HLS manifest then never requested a segment
    // and died 905 at 0:00 (beta7.3, 2026-12-15). HLS is fallback only.
    return {
      contentUrl: pick.localUrl,
      contentType: "video/mp4",
      codec: mime(pick).includes("mp4a") ? "avc1+mp4a" : "avc1",
      sourceKind: "progressive-mp4",
    };
  }
  // No muxed avc1+mp4a: YouTube adaptive audio is Opus-only and its HLS
  // stalls BUFFERING at 0:00 on the Bedroom Chromecast (beta7.4: segments
  // relayed 200, never played, no sound). Remux instead: copy avc1 video,
  // transcode audio to AAC, muxed HLS from the relay. Prefer ≤720p to keep
  // the LAN/ffmpeg load light on the sender machine.
  const avc1VideoOnly = variants
    .filter((v) => mime(v).includes("avc1") && (v.height ?? 0) <= 720)
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
  const audioTrack = (info.audioTracks ?? []).find((t) => t.localUrl?.trim() && t.available !== false);
  if (avc1VideoOnly && audioTrack) {
    return {
      contentUrl: avc1VideoOnly.localUrl,
      contentType: "video/mp4",
      codec: "avc1+aac-remux",
      sourceKind: "remux-mp4",
      remuxVideoUrl: avc1VideoOnly.localUrl,
      remuxAudioUrl: audioTrack.localUrl,
    };
  }
  if (info.hlsManifestUrl) {
    return {
      contentUrl: info.hlsManifestUrl,
      contentType: "application/x-mpegURL",
      codec: "hls",
      sourceKind: "hls",
    };
  }
  if (variants.length === 0 && info.localUrl?.trim()) {
    // No variant metadata to judge codecs by — legacy progressive path.
    return {
      contentUrl: info.localUrl,
      contentType: "video/mp4",
      codec: "unknown",
      sourceKind: "legacy-progressive",
    };
  }
  const seen = [...new Set(variants.map((v) => v.mimeType ?? "unknown"))].join(" | ");
  throw {
    stage: "load",
    message: `No Chromecast-compatible H.264+AAC source for this video (saw: ${seen || "none"}). Cast needs avc1+mp4a; AV1/VP9/Opus fails on this Chromecast (error 905).`,
  };
}

/** Extract clean audio content URL and base MIME type for Chromecast. */
export function selectCastAudioSource(info: MusicStreamInfo): { contentUrl: string; contentType: string } {
  const baseMime = info.mimeType.split(";")[0]?.trim() || "audio/mp4";
  return { contentUrl: info.audioUrl, contentType: baseMime };
}

/** Build a compact queue preview window (up to 6 items starting at the current track) for the custom receiver. */
export function buildQueuePreview(queue: CastQueueItem[], currentIndex: number): CastQueuePreviewItem[] {
  if (queue.length === 0) return [];
  const start = Math.max(0, Math.min(currentIndex, queue.length - 1));
  return queue.slice(start, start + 6).map((item, offset) => ({
    id: item.id,
    title: item.title,
    artist: item.artist,
    artworkUrl: item.artworkUrl,
    isCurrent: offset === 0,
  }));
}
