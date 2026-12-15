import { useCallback } from "react";
import { SETTINGS } from "../settings/schema";
import { getSettingValue, setSettingValue, useAppSettingsStore } from "../../store/useAppSettingsStore";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";

/** True when persisted Audio-only mode is enabled. */
export function isAudioOnlyMode(): boolean {
  return getSettingValue(SETTINGS.AUDIO_ONLY_MODE) === "true";
}

/**
 * Pure policy: while Audio-only mode is enabled and music has an active track,
 * any video element must be fully unmounted rather than hidden.
 */
export function shouldUnmountVideoElement(audioOnly: boolean, hasActiveMusic: boolean): boolean {
  return audioOnly && hasActiveMusic;
}

/** Pure policy: video preloading / prefetching is disabled in Audio-only mode. */
export function shouldAllowVideoPreload(audioOnly: boolean): boolean {
  return !audioOnly;
}

/**
 * Persist Audio-only mode. When turning it on while an in-place official music
 * video is active, immediately exit video mode back to audio playback at the
 * current timestamp so the `<video>` element unmounts while music keeps playing.
 */
export async function setAudioOnlyMode(enabled: boolean): Promise<boolean> {
  if (enabled) {
    const music = useMusicPlayerStore.getState();
    if (music.videoMode) {
      music.exitOfficialVideo();
    }
  }
  return setSettingValue(SETTINGS.AUDIO_ONLY_MODE, enabled ? "true" : "false");
}

export async function toggleAudioOnlyMode(): Promise<boolean> {
  return setAudioOnlyMode(!isAudioOnlyMode());
}

/** Reactive hook for Audio-only mode backed by the persisted app settings store. */
export function useAudioOnlyMode() {
  const audioOnly = useAppSettingsStore((s) => s.values[SETTINGS.AUDIO_ONLY_MODE] === "true");
  const setAudioOnly = useCallback((enabled: boolean) => {
    void setAudioOnlyMode(enabled);
  }, []);
  const toggleAudioOnly = useCallback(() => {
    void toggleAudioOnlyMode();
  }, []);
  return [audioOnly, setAudioOnly, toggleAudioOnly] as const;
}
