import type { SongItem } from "../types/music";

export type QueueRepeatMode = "none" | "one" | "all";

export interface QueuePosition {
  queue: SongItem[];
  currentIndex: number;
  isShuffle?: boolean;
  repeatMode: QueueRepeatMode;
  playedIds?: readonly string[];
}

/**
 * The queue index that plays after the current one, or -1 when none does.
 * Shuffle rearranges the queue itself once, so the next track is always the
 * following entry. Repeat-one, and repeat-all over a single song, replay what
 * is already loaded, so they have no next track to warm.
 *
 * A non-shuffled caller that passes `playedIds` (the genius/radio lane)
 * skips tracks the session already played instead of warming them again.
 */
export function upcomingIndex({ queue, currentIndex, isShuffle, repeatMode, playedIds }: QueuePosition): number {
  if (queue.length === 0 || currentIndex < 0 || repeatMode === "one") return -1;
  let nextIndex = currentIndex + 1;
  if (!isShuffle && playedIds && repeatMode !== "all") {
    while (nextIndex < queue.length && playedIds.includes(queue[nextIndex]!.videoId ?? queue[nextIndex]!.id)) nextIndex++;
  }
  if (nextIndex < queue.length) return nextIndex;
  return repeatMode === "all" && currentIndex !== 0 ? 0 : -1;
}

/** No-op retained for callers that previously cleared per-step shuffle state. */
export function resetQueueOrder(): void {}
