/**
 * The video audio delay (lip-sync): milliseconds the sound runs behind (+) or
 * ahead of (-) the picture. One setting drives two mechanisms — a clock offset
 * between the separate adaptive-playback audio element and the video element
 * (both directions, every platform), and a DelayNode in the video equalizer
 * chain for a combined stream's own audio (positive only, only where WebAudio
 * routing works). Both read the same value, so the slider means one thing.
 */

/** Milliseconds of delay, either direction. */
export const AUDIO_DELAY_MIN_MS = -1000;
export const AUDIO_DELAY_MAX_MS = 1000;
export const AUDIO_DELAY_STEP_MS = 25;
export const AUDIO_DELAY_DEFAULT_MS = 0;

/** The longest delay the equalizer's DelayNode must hold, in seconds. */
export const AUDIO_DELAY_MAX_SECONDS = 1;

export function clampAudioDelayMs(ms: number): number {
  if (!Number.isFinite(ms)) return AUDIO_DELAY_DEFAULT_MS;
  return Math.max(AUDIO_DELAY_MIN_MS, Math.min(AUDIO_DELAY_MAX_MS, Math.round(ms)));
}

/** Milliseconds as the seconds a DelayNode's delayTime (or a clock offset) takes. */
export function audioDelaySeconds(ms: number): number {
  return clampAudioDelayMs(ms) / 1000;
}

/** "+250 ms", "-100 ms", "0 ms" — the value the player menu shows beside the slider. */
export function formatAudioDelay(ms: number): string {
  const clamped = clampAudioDelayMs(ms);
  if (clamped === 0) return "0 ms";
  return `${clamped > 0 ? "+" : ""}${clamped} ms`;
}
