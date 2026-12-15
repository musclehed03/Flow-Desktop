import { useMixedMediaQueueStore } from "../mixedMediaQueue";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";
import { usePlayerStore } from "../../store/usePlayerStore";

/** Dispatched ONLY on deliberate user-initiated clearPlayer(), never on navigation. */
export const PLAYER_CLEARED_EVENT = "flow-player-cleared";

/**
 * Returns true when either the video player or the music player has active
 * playback or queued items that can be explicitly cleared.
 */
export function hasClearablePlayback(): boolean {
  const video = usePlayerStore.getState();
  if (video.currentVideo !== null || video.queue.length > 0) return true;
  const music = useMusicPlayerStore.getState();
  return music.currentTrack !== null || music.queue.length > 0;
}

/**
 * Explicit, deliberate clear of both video and music playback and queues.
 * Never invoked automatically by navigation, tab switching, or overlay collapse.
 */
export function clearPlayer(): void {
  useMixedMediaQueueStore.getState().stop();
  usePlayerStore.getState().clearQueue();
  useMusicPlayerStore.getState().dismiss();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PLAYER_CLEARED_EVENT));
  }
}
