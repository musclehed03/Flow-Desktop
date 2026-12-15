import { useEffect } from "react";

import { SETTINGS } from "./settings/schema";
import { getSettingValue, setSettingValue, useAppSettingsStore } from "../store/useAppSettingsStore";
import { useMusicPlayerStore } from "../store/useMusicPlayerStore";
import { usePlayerStore } from "../store/usePlayerStore";

const PERSIST_DEBOUNCE_MS = 300;

interface SyncedVolumeState {
  volume: number;
  muted: boolean;
  volumeBoost: number;
}

// Shared across all mounted hosts (GlobalMusicAudio + Player) so overlapping
// mounts never fight over stale per-mount refs or clobber in-flight changes.
let activeMounts = 0;
let hydrated = false;
let lastSynced: SyncedVolumeState = { volume: 1, muted: false, volumeBoost: 1 };
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPersist: SyncedVolumeState | null = null;

function readPersistedVolume(): SyncedVolumeState {
  const storedVolume = Number(getSettingValue(SETTINGS.PLAYER_VOLUME));
  const storedMuted = getSettingValue(SETTINGS.PLAYER_MUTED) === "true";
  const storedBoost = Number(getSettingValue(SETTINGS.PLAYER_VOLUME_BOOST));
  return {
    volume: Number.isFinite(storedVolume) ? Math.min(1, Math.max(0, storedVolume)) : 1,
    muted: storedMuted,
    volumeBoost: Number.isFinite(storedBoost) ? storedBoost : 1,
  };
}

function applyToStores(state: SyncedVolumeState): void {
  const video = usePlayerStore.getState();
  if (video.volume !== state.volume) video.setVolume(state.volume);
  if (usePlayerStore.getState().muted !== state.muted) video.setMuted(state.muted);
  if (usePlayerStore.getState().volumeBoost !== state.volumeBoost) {
    video.setVolumeBoost(state.volumeBoost);
  }

  const music = useMusicPlayerStore.getState();
  if (music.volume !== state.volume) music.setVolume(state.volume);
  if (useMusicPlayerStore.getState().isMuted !== state.muted) music.setMuted(state.muted);
}

function clearPendingPersist(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  pendingPersist = null;
}

function flushPendingPersist(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (!pendingPersist) return;
  const toPersist = pendingPersist;
  pendingPersist = null;
  void setSettingValue(SETTINGS.PLAYER_VOLUME, String(toPersist.volume));
  void setSettingValue(SETTINGS.PLAYER_VOLUME_BOOST, String(toPersist.volumeBoost));
  void setSettingValue(SETTINGS.PLAYER_MUTED, String(toPersist.muted));
}

function schedulePersist(next: SyncedVolumeState): void {
  pendingPersist = next;
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    flushPendingPersist();
  }, PERSIST_DEBOUNCE_MS);
}

/**
 * One volume for the whole app (fixes batch #5). The video player and the
 * music player used to keep separate levels — video in the SQLite
 * PLAYER_VOLUME / PLAYER_MUTED settings, music in its own profile-storage
 * config — so the two engines played at different levels (15% vs 100%) and
 * muting one left the other audible. The settings keys are now the single
 * source of truth: both stores hydrate from them on launch, and a change in
 * either store mirrors to the other and persists.
 *
 * Mounted in the video player and in the music audio host, so it runs in the
 * main window (both engines) and in the pop-out window, where the second
 * webview opens at the level the main window was playing at rather than at
 * the store default. Sync state and the debounce timer are shared across
 * mounts so a second mount never re-hydrates stale settings over an in-flight
 * change, and unmounting the last host flushes any pending write so a later
 * remount rehydrates the persisted level rather than the default 1.0.
 */
export function usePersistedPlayerVolume(): void {
  const settingsLoaded = useAppSettingsStore((state) => state.loaded);
  const volume = usePlayerStore((state) => state.volume);
  const muted = usePlayerStore((state) => state.muted);
  const musicVolume = useMusicPlayerStore((state) => state.volume);
  const musicMuted = useMusicPlayerStore((state) => state.isMuted);
  const volumeBoost = usePlayerStore((state) => state.volumeBoost);

  useEffect(() => {
    activeMounts += 1;
    return () => {
      activeMounts = Math.max(0, activeMounts - 1);
      if (activeMounts === 0) {
        flushPendingPersist();
        hydrated = false;
      }
    };
  }, []);

  useEffect(() => {
    if (!settingsLoaded) {
      clearPendingPersist();
      hydrated = false;
      return;
    }
    if (hydrated) return;
    hydrated = true;
    const persisted = readPersistedVolume();
    applyToStores(persisted);
    lastSynced = persisted;
  }, [settingsLoaded]);

  // Any change in either engine mirrors to the other and persists.
  useEffect(() => {
    if (!hydrated || !settingsLoaded) return;
    const video = usePlayerStore.getState();
    const music = useMusicPlayerStore.getState();
    const last = lastSynced;
    const videoChanged = video.volume !== last.volume || video.muted !== last.muted;
    const musicChanged = music.volume !== last.volume || music.isMuted !== last.muted;
    const boostChanged = video.volumeBoost !== last.volumeBoost;

    if (videoChanged && !musicChanged) {
      if (music.volume !== video.volume) music.setVolume(video.volume);
      if (useMusicPlayerStore.getState().isMuted !== video.muted) music.setMuted(video.muted);
      lastSynced = { volume: video.volume, muted: video.muted, volumeBoost: video.volumeBoost };
      schedulePersist(lastSynced);
    } else if (musicChanged && !videoChanged) {
      if (video.volume !== music.volume) video.setVolume(music.volume);
      if (usePlayerStore.getState().muted !== music.isMuted) video.setMuted(music.isMuted);
      lastSynced = {
        volume: music.volume,
        muted: music.isMuted,
        volumeBoost: usePlayerStore.getState().volumeBoost,
      };
      schedulePersist(lastSynced);
    } else if (videoChanged && musicChanged) {
      if (video.volume === music.volume && video.muted === music.isMuted) {
        lastSynced = { volume: video.volume, muted: video.muted, volumeBoost: video.volumeBoost };
        schedulePersist(lastSynced);
      } else {
        // Both stores diverged from lastSynced and disagree — converge on the
        // persisted value so neither snaps to an unhydrated default.
        clearPendingPersist();
        const persisted = readPersistedVolume();
        applyToStores(persisted);
        lastSynced = persisted;
      }
    } else if (boostChanged) {
      lastSynced = { ...last, volumeBoost: video.volumeBoost };
      schedulePersist(lastSynced);
    }
  }, [settingsLoaded, musicMuted, musicVolume, muted, volume, volumeBoost]);
}
