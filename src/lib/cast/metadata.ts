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
  if (item.song) return mapSongToCastMetadata(item.song);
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
 * Progressive muxed MP4 first: Flow's synthetic DASH carries Opus audio and
 * AV1/VP9 adaptation sets that CAF/Shaka on Chromecast fails to start,
 * leaving the generic app-name splash (live Bedroom failure 2026-12-15).
 * HLS next, DASH only when nothing else exists. */
export function selectCastVideoSource(info: StreamInfo): { contentUrl: string; contentType: string } {
  if (info.localUrl?.trim()) {
    return { contentUrl: info.localUrl, contentType: "video/mp4" };
  }
  if (info.hlsManifestUrl) {
    return { contentUrl: info.hlsManifestUrl, contentType: "application/x-mpegURL" };
  }
  if (info.dashManifestUrl) {
    return { contentUrl: info.dashManifestUrl, contentType: "application/dash+xml" };
  }
  return { contentUrl: info.localUrl, contentType: "video/mp4" };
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
