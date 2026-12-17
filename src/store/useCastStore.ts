import { create } from "zustand";

import {
  castApi,
  normalizeCastError,
  type CastCustomState,
  type CastDevice,
  type CastError,
  type CastSessionSnapshot,
} from "../lib/cast/api";
import {
  buildQueuePreview,
  castQueueItemToMetadata,
  selectCastAudioSource,
  selectCastVideoSource,
  songToCastQueueItem,
  songToCastVideoQueueItem,
  videoToCastQueueItem,
  type CastMediaKind,
  type CastQueueItem,
} from "../lib/cast/metadata";
import { resolveMusicStream } from "../lib/musicStreamResolution";
import { resolveStreamInfo } from "../lib/streamResolution";
import { resolveOfficialVideo } from "../lib/officialVideo";
import { fisherYates } from "../lib/musicShuffle";
import { useMusicPlayerStore } from "./useMusicPlayerStore";
import { usePlayerStore } from "./usePlayerStore";
import { getSettingValue } from "./useAppSettingsStore";
import { SETTINGS } from "../lib/settings/schema";
import type { MusicAudioQuality } from "../lib/api/music";
import { musicAudioEngine } from "../lib/audio/musicAudioEngine";
import { getOfficialVideoController } from "../lib/officialVideoPlayback";

export type CastRepeatMode = "none" | "one" | "all";
export type CastConnectionState = "idle" | "connecting" | "connected" | "error";

export interface CastStoreState {
  devices: CastDevice[];
  isDiscovering: boolean;
  connectionState: CastConnectionState;
  activeDevice: CastDevice | null;
  error: CastError | null;

  mediaKind: CastMediaKind | null;
  queue: CastQueueItem[];
  unshuffledQueue: CastQueueItem[] | null;
  currentIndex: number;

  playerState: string;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  isShuffle: boolean;
  repeatMode: CastRepeatMode;
  repeatModeBeforeOne: Exclude<CastRepeatMode, "one">;

  discover: () => Promise<CastDevice[]>;
  clearError: () => void;
  startCast: (device: CastDevice, preferredKind?: CastMediaKind) => Promise<void>;
  applySnapshot: (snapshot: CastSessionSnapshot) => void;

  togglePlay: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  jumpToQueueIndex: (index: number) => Promise<void>;
  seek: (positionSeconds: number) => Promise<void>;
  setVolume: (level: number) => Promise<void>;
  toggleMute: () => Promise<void>;
  toggleShuffle: () => Promise<void>;
  cycleRepeat: () => Promise<void>;
  stopCast: () => Promise<void>;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function buildCustomState(state: Pick<
  CastStoreState,
  "isShuffle" | "repeatMode" | "mediaKind" | "currentIndex" | "queue"
>): CastCustomState {
  return {
    shuffle: state.isShuffle,
    repeatMode: state.repeatMode,
    mediaKind: state.mediaKind ?? "audio",
    queueIndex: Math.max(0, state.currentIndex),
    queueTotal: state.queue.length,
    queuePreview: buildQueuePreview(state.queue, state.currentIndex),
  };
}

/** Break repeat-1 back to the mode active before Repeat One was chosen. */
function breakRepeatOne(
  repeatMode: CastRepeatMode,
  repeatModeBeforeOne: Exclude<CastRepeatMode, "one">,
): CastRepeatMode {
  return repeatMode === "one" ? repeatModeBeforeOne : repeatMode;
}

async function resolveCastMediaUrl(
  item: CastQueueItem,
): Promise<{ contentUrl: string; contentType: string; codec?: string; sourceKind?: string; remuxVideoUrl?: string; remuxAudioUrl?: string; mediaKindOverride?: CastMediaKind }> {
  if (item.mediaKind === "audio") {
    const rawQuality = getSettingValue(SETTINGS.MUSIC_AUDIO_QUALITY);
    const quality: MusicAudioQuality =
      rawQuality === "High" || rawQuality === "Medium" || rawQuality === "Low" ? rawQuality : "Auto";
    const info = await resolveMusicStream(item.id, quality, { preferAac: true });
    return selectCastAudioSource(info);
  }
  let videoId = item.id;
  if (item.song && videoId === (item.song.videoId ?? item.song.id)) {
    const resolution = await resolveOfficialVideo(item.song).catch(() => null);
    if (resolution?.status === "available" && resolution.videoId) {
      videoId = resolution.videoId;
    } else if (resolution?.status === "unavailable") {
      // No official video for this track: honest audio fallback for this
      // queue item only (album-art on TV), never a silent whole-queue audio cast.
      const rawQuality = getSettingValue(SETTINGS.MUSIC_AUDIO_QUALITY);
      const quality: MusicAudioQuality =
        rawQuality === "High" || rawQuality === "Medium" || rawQuality === "Low" ? rawQuality : "Auto";
      const audioInfo = await resolveMusicStream(item.song.videoId ?? item.song.id, quality, { preferAac: true });
      return { ...selectCastAudioSource(audioInfo), mediaKindOverride: "audio" as const };
    }
  }
  const info = await resolveStreamInfo(videoId);
  return selectCastVideoSource(info);
}

/** Capture active queue and position from either the music or video store. */
function snapshotLocalPlayback(preferredKind?: CastMediaKind): {
  mediaKind: CastMediaKind;
  queue: CastQueueItem[];
  currentIndex: number;
  startTimeSeconds: number;
  isShuffle: boolean;
  repeatMode: CastRepeatMode;
  repeatModeBeforeOne: Exclude<CastRepeatMode, "one">;
} | null {
  const music = useMusicPlayerStore.getState();
  const video = usePlayerStore.getState();

  const pickVideo =
    preferredKind === "video"
      ? video.currentVideo !== null
      : preferredKind === "audio"
        ? false
        : video.currentVideo !== null && (video.isPlaying || !music.currentTrack);

  if (pickVideo && video.currentVideo) {
    const rawQueue = video.queue.length > 0 ? video.queue : [video.currentVideo];
    const idx = Math.max(
      0,
      rawQueue.findIndex((v) => v.id === video.currentVideo?.id),
    );
    return {
      mediaKind: "video",
      queue: rawQueue.map(videoToCastQueueItem),
      currentIndex: idx,
      startTimeSeconds: Math.max(0, video.currentTime),
      isShuffle: video.isShuffle,
      repeatMode: video.repeatMode,
      repeatModeBeforeOne: video.repeatModeBeforeOne,
    };
  }

  const officialVideoOn =
    preferredKind !== "audio" &&
    music.currentTrack !== null &&
    ((music.videoMode && Boolean(music.officialVideoId)) ||
      (music.officialVideoAuto && music.officialVideoResolution?.status === "available"));
  if (officialVideoOn && music.currentTrack) {
    const rawQueue = music.queue.length > 0 ? music.queue : [music.currentTrack];
    const idx = Math.max(
      0,
      rawQueue.findIndex((s) => (s.videoId ?? s.id) === (music.currentTrack?.videoId ?? music.currentTrack?.id)),
    );
    const currentOfficialId =
      music.officialVideoId ??
      (music.officialVideoResolution?.status === "available" ? music.officialVideoResolution.videoId : null);
    return {
      mediaKind: "video",
      queue: rawQueue.map((song, i) =>
        songToCastVideoQueueItem(song, i === idx ? currentOfficialId : null),
      ),
      currentIndex: idx,
      startTimeSeconds: Math.max(0, music.progress),
      isShuffle: music.isShuffle,
      repeatMode: music.repeatMode,
      repeatModeBeforeOne: music.repeatModeBeforeOne,
    };
  }

  if (music.currentTrack) {
    const rawQueue = music.queue.length > 0 ? music.queue : [music.currentTrack];
    const idx = Math.max(
      0,
      rawQueue.findIndex((s) => (s.videoId ?? s.id) === (music.currentTrack?.videoId ?? music.currentTrack?.id)),
    );
    return {
      mediaKind: "audio",
      queue: rawQueue.map(songToCastQueueItem),
      currentIndex: idx,
      startTimeSeconds: Math.max(0, music.progress),
      isShuffle: music.isShuffle,
      repeatMode: music.repeatMode,
      repeatModeBeforeOne: music.repeatModeBeforeOne,
    };
  }

  if (video.currentVideo) {
    const rawQueue = video.queue.length > 0 ? video.queue : [video.currentVideo];
    const idx = Math.max(
      0,
      rawQueue.findIndex((v) => v.id === video.currentVideo?.id),
    );
    return {
      mediaKind: "video",
      queue: rawQueue.map(videoToCastQueueItem),
      currentIndex: idx,
      startTimeSeconds: Math.max(0, video.currentTime),
      isShuffle: video.isShuffle,
      repeatMode: video.repeatMode,
      repeatModeBeforeOne: video.repeatModeBeforeOne,
    };
  }

  return null;
}

function pauseLocalEngines() {
  // TV only while casting: pause every local engine unconditionally.
  // Official-video <video> keeps playing if only the music store flag flips,
  // which double-played audio on the Bluetooth speaker + TV.
  musicAudioEngine.pause();
  getOfficialVideoController()?.pause();
  useMusicPlayerStore.setState({ isPlaying: false });
  const video = usePlayerStore.getState();
  if (video.isPlaying) {
    video.setIsPlaying(false);
  }
}

export const useCastStore = create<CastStoreState>((set, get) => {
  const loadIndexOnReceiver = async (index: number, startTimeSeconds = 0) => {
    const state = get();
    const item = state.queue[index];
    if (!item) return;

    set({
      currentIndex: index,
      currentTime: startTimeSeconds,
      duration: item.durationSeconds ?? 0,
      playerState: "BUFFERING",
      isLoading: true,
      error: null,
    });

    try {
      const { contentUrl, contentType, codec, sourceKind, remuxVideoUrl, remuxAudioUrl, mediaKindOverride } = await resolveCastMediaUrl(item);
      const metadata = { ...castQueueItemToMetadata(item), ...(mediaKindOverride ? { mediaKind: mediaKindOverride } : {}) };
      const customState = buildCustomState({ ...get(), currentIndex: index });
      const snapshot = await castApi.load({
        contentUrl,
        contentType,
        codec: codec ?? null,
        sourceKind: sourceKind ?? null,
        remuxVideoUrl: remuxVideoUrl ?? null,
        remuxAudioUrl: remuxAudioUrl ?? null,
        metadata,
        startTimeSeconds,
        autoplay: true,
        customState,
      });
      set({ isLoading: false });
      get().applySnapshot(snapshot);
    } catch (err) {
      set({
        error: normalizeCastError(err, "load"),
        playerState: "IDLE",
        isLoading: false,
      });
    }
  };

  return {
    devices: [],
    isDiscovering: false,
    connectionState: "idle",
    activeDevice: null,
    error: null,

    mediaKind: null,
    queue: [],
    unshuffledQueue: null,
    currentIndex: 0,

    playerState: "IDLE",
    isLoading: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    muted: false,
    isShuffle: false,
    repeatMode: "none",
    repeatModeBeforeOne: "none",

    clearError: () => set({ error: null }),

    discover: async () => {
      set({ isDiscovering: true, error: null });
      try {
        const devices = await castApi.discover();
        set({ devices, isDiscovering: false });
        return devices;
      } catch (err) {
        set({
          isDiscovering: false,
          error: normalizeCastError(err, "discovery"),
        });
        return [];
      }
    },

    startCast: async (device, preferredKind) => {
      const local = snapshotLocalPlayback(preferredKind);
      if (!local) {
        set({
          connectionState: "error",
          error: {
            stage: "load",
            message: "Start playing a track or video before casting.",
          },
        });
        return;
      }

      if (local.mediaKind === "video" && !device.supportsVideo) {
        set({
          connectionState: "error",
          error: {
            stage: "load",
            message: `${device.name} supports audio casting only.`,
          },
        });
        return;
      }

      set({
        connectionState: "connecting",
        activeDevice: device,
        error: null,
        mediaKind: local.mediaKind,
        queue: local.queue,
        unshuffledQueue: null,
        currentIndex: local.currentIndex,
        isShuffle: local.isShuffle,
        repeatMode: local.repeatMode,
        repeatModeBeforeOne: local.repeatModeBeforeOne,
      });

      try {
        const connectedSnap = await castApi.connect(device);
        set({
          connectionState: "connected",
          activeDevice: connectedSnap.device ?? device,
          volume: connectedSnap.volume,
          muted: connectedSnap.muted,
        });
      } catch (err) {
        set({
          connectionState: "error",
          activeDevice: null,
          error: normalizeCastError(err, "connect"),
        });
        return;
      }

      pauseLocalEngines();
      await loadIndexOnReceiver(local.currentIndex, local.startTimeSeconds);
    },

    applySnapshot: (snapshot) => {
      const prev = get();
      if (!snapshot.connected && prev.connectionState === "connected") {
        set({
          connectionState: "idle",
          activeDevice: null,
          playerState: "IDLE",
        });
        return;
      }

      set({
        playerState: snapshot.playerState || prev.playerState,
        currentTime: Number.isFinite(snapshot.currentTime) ? snapshot.currentTime : prev.currentTime,
        duration:
          Number.isFinite(snapshot.duration) && snapshot.duration > 0
            ? snapshot.duration
            : prev.duration,
        volume: Number.isFinite(snapshot.volume) ? clamp01(snapshot.volume) : prev.volume,
        muted: snapshot.muted,
      });

      // Auto-advance when the receiver finishes the current track cleanly.
      if (
        snapshot.connected &&
        snapshot.playerState === "IDLE" &&
        snapshot.idleReason === "FINISHED" &&
        prev.playerState !== "IDLE"
      ) {
        const { repeatMode, currentIndex, queue } = get();
        if (repeatMode === "one") {
          void loadIndexOnReceiver(currentIndex, 0);
        } else if (currentIndex + 1 < queue.length) {
          void loadIndexOnReceiver(currentIndex + 1, 0);
        } else if (repeatMode === "all" && queue.length > 0) {
          void loadIndexOnReceiver(0, 0);
        }
      }
    },

    togglePlay: async () => {
      const { playerState } = get();
      try {
        if (playerState === "PLAYING" || playerState === "BUFFERING") {
          await castApi.pause();
          set({ playerState: "PAUSED" });
        } else {
          await castApi.play();
          set({ playerState: "PLAYING" });
        }
      } catch (err) {
        set({ error: normalizeCastError(err, "load") });
      }
    },

    next: async () => {
      const { queue, currentIndex, repeatMode, repeatModeBeforeOne } = get();
      if (queue.length === 0) return;

      // Repeat-1 break rule: manual next breaks out of repeat-1.
      const nextRepeat = breakRepeatOne(repeatMode, repeatModeBeforeOne);
      if (nextRepeat !== repeatMode) {
        set({ repeatMode: nextRepeat });
      }

      const nextIdx =
        currentIndex + 1 < queue.length
          ? currentIndex + 1
          : nextRepeat === "all"
            ? 0
            : -1;
      if (nextIdx >= 0) {
        await loadIndexOnReceiver(nextIdx, 0);
      }
    },

    previous: async () => {
      const { queue, currentIndex, currentTime, repeatMode, repeatModeBeforeOne } = get();
      if (queue.length === 0) return;

      if (currentTime > 3) {
        await get().seek(0);
        return;
      }

      // Repeat-1 break rule: manual previous breaks out of repeat-1.
      const nextRepeat = breakRepeatOne(repeatMode, repeatModeBeforeOne);
      if (nextRepeat !== repeatMode) {
        set({ repeatMode: nextRepeat });
      }

      const prevIdx =
        currentIndex > 0
          ? currentIndex - 1
          : nextRepeat === "all"
            ? queue.length - 1
            : 0;
      await loadIndexOnReceiver(prevIdx, 0);
    },

    jumpToQueueIndex: async (index) => {
      const { queue, repeatMode, repeatModeBeforeOne } = get();
      if (index < 0 || index >= queue.length) return;

      // Repeat-1 break rule: selecting a track breaks out of repeat-1.
      const nextRepeat = breakRepeatOne(repeatMode, repeatModeBeforeOne);
      if (nextRepeat !== repeatMode) {
        set({ repeatMode: nextRepeat });
      }

      await loadIndexOnReceiver(index, 0);
    },

    seek: async (positionSeconds) => {
      const clamped = Math.max(0, positionSeconds);
      set({ currentTime: clamped });
      try {
        await castApi.seek(clamped);
      } catch (err) {
        set({ error: normalizeCastError(err, "load") });
      }
    },

    setVolume: async (level) => {
      const clamped = clamp01(level);
      const muted = clamped === 0;
      set({ volume: clamped, muted });
      try {
        await castApi.setVolume(clamped, muted);
      } catch (err) {
        set({ error: normalizeCastError(err, "connect") });
      }
    },

    toggleMute: async () => {
      const { volume, muted } = get();
      const nextMuted = !muted;
      set({ muted: nextMuted });
      try {
        await castApi.setVolume(volume, nextMuted);
      } catch (err) {
        set({ error: normalizeCastError(err, "connect") });
      }
    },

    toggleShuffle: async () => {
      const { isShuffle, queue, unshuffledQueue, currentIndex } = get();
      const currentItem = queue[currentIndex];
      if (!isShuffle) {
        const rest = queue.filter((_, idx) => idx !== currentIndex);
        const shuffled = currentItem ? [currentItem, ...fisherYates(rest)] : fisherYates(rest);
        set({
          isShuffle: true,
          unshuffledQueue: [...queue],
          queue: shuffled,
          currentIndex: 0,
        });
      } else {
        const restored = unshuffledQueue ?? queue;
        const restoredIdx = currentItem
          ? Math.max(0, restored.findIndex((item) => item.id === currentItem.id))
          : 0;
        set({
          isShuffle: false,
          unshuffledQueue: null,
          queue: restored,
          currentIndex: restoredIdx,
        });
      }
      await castApi.syncState(buildCustomState(get())).catch(() => {});
    },

    cycleRepeat: async () => {
      const { repeatMode, repeatModeBeforeOne } = get();
      const nextMode: CastRepeatMode =
        repeatMode === "none" ? "all" : repeatMode === "all" ? "one" : "none";
      const nextBeforeOne: Exclude<CastRepeatMode, "one"> =
        nextMode === "one"
          ? repeatMode === "one"
            ? repeatModeBeforeOne
            : repeatMode
          : nextMode;

      set({ repeatMode: nextMode, repeatModeBeforeOne: nextBeforeOne });
      await castApi.syncState(buildCustomState(get())).catch(() => {});
    },

    stopCast: async () => {
      if (get().isLoading) return; // stop queued during remux/load would fire after LOAD and revoke relay before TV fetches
      const { mediaKind, queue, currentIndex, currentTime, isShuffle, repeatMode, repeatModeBeforeOne } = get();
      const activeItem = queue[currentIndex] ?? null;

      let resumePosition = currentTime;
      let shouldResume = get().playerState === "PLAYING" || get().playerState === "BUFFERING";
      try {
        const stopRes = await castApi.stop();
        if (Number.isFinite(stopRes.lastPositionSeconds) && stopRes.lastPositionSeconds > 0) {
          resumePosition = stopRes.lastPositionSeconds;
        }
        shouldResume = stopRes.wasPlaying || shouldResume;
      } catch {
        // Always clean up local cast state even if the remote device already dropped.
      }

      set({
        connectionState: "idle",
        activeDevice: null,
        playerState: "IDLE",
        error: null,
        mediaKind: null,
        queue: [],
        unshuffledQueue: null,
        currentIndex: 0,
        currentTime: 0,
        duration: 0,
      });

      // Return playback local at the current track and position.
      if (!activeItem) return;
      if (activeItem.song) {
        const music = useMusicPlayerStore.getState();
        const sameTrack =
          music.currentTrack &&
          (music.currentTrack.videoId ?? music.currentTrack.id) === activeItem.id;
        useMusicPlayerStore.setState({
          isShuffle,
          repeatMode,
          repeatModeBeforeOne,
        });
        if (sameTrack) {
          music.seek(resumePosition);
          if (shouldResume && !useMusicPlayerStore.getState().isPlaying) {
            music.togglePlay();
          }
        } else {
          const songs = queue.map((q) => q.song).filter((s): s is NonNullable<typeof s> => Boolean(s));
          if (songs.length > 0) {
            useMusicPlayerStore.setState({ queue: songs, currentIndex });
          }
          await music.playTrack(activeItem.song);
          if (resumePosition > 0) {
            useMusicPlayerStore.getState().seek(resumePosition);
          }
        }
      } else if (mediaKind === "video" && activeItem.video) {
        const player = usePlayerStore.getState();
        const videos = queue.map((q) => q.video).filter((v): v is NonNullable<typeof v> => Boolean(v));
        player.setQueue(videos.length > 0 ? videos : [activeItem.video], currentIndex);
        player.setCurrentVideo(activeItem.video);
        usePlayerStore.setState({
          currentTime: resumePosition,
          isPlaying: shouldResume,
          isShuffle,
          repeatMode,
          repeatModeBeforeOne,
        });
      }
    },
  };
});
