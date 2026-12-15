/**
 * Lightweight bridge between `useMusicPlayerStore` / `MusicScrubber` and the
 * mounted in-place `<video>` element in `OfficialVideoStage`.
 *
 * Keeps the store decoupled from DOM elements while letting Play, Pause, Seek,
 * Volume, Mute, and the live scrubber clock drive the official MV seamlessly
 * in place on the same queue and position.
 */
export interface OfficialVideoPlaybackController {
  play: () => Promise<void> | void;
  pause: () => void;
  seek: (seconds: number) => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
}

let activeController: OfficialVideoPlaybackController | null = null;

export function registerOfficialVideoController(controller: OfficialVideoPlaybackController): () => void {
  activeController = controller;
  return () => {
    if (activeController === controller) activeController = null;
  };
}

export function getOfficialVideoController(): OfficialVideoPlaybackController | null {
  return activeController;
}

export function getOfficialVideoCurrentTime(): number {
  return activeController?.getCurrentTime() ?? 0;
}
