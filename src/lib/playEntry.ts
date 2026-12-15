import type { SongItem } from "../types/music";
const id = (t: SongItem) => t.videoId ?? t.id;
export const isMusicVideoTrack = (t: SongItem) => !!t.musicVideoType && t.musicVideoType !== "MUSIC_VIDEO_TYPE_ATV";
/** One-click queues: deduped. Music = audio tracks; Videos = known music videos only. */
export function playEntryQueues(tracks: SongItem[]): { music: SongItem[]; videos: SongItem[] } {
  const seen = new Set<string>(); const music: SongItem[] = []; const videos: SongItem[] = [];
  for (const t of tracks) { if (!id(t) || seen.has(id(t))) continue; seen.add(id(t));
    (isMusicVideoTrack(t) ? videos : music).push(t); }
  return { music, videos };
}
