import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  isAudioOnlyMode,
  setAudioOnlyMode,
  shouldAllowVideoPreload,
  shouldUnmountVideoElement,
  toggleAudioOnlyMode,
} from "./audioOnlyMode";
import { shouldWatchSong } from "../musicVideoRouting";
import { SETTINGS } from "../settings/schema";
import { clearOfficialVideoCache } from "../officialVideo";
import { registerOfficialVideoController } from "../officialVideoPlayback";
import { musicAudioEngine } from "../audio/musicAudioEngine";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";
import { usePlayerStore } from "../../store/usePlayerStore";
import { useLikesStore } from "../../store/useLikesStore";
import { GlobalVideoPlayer } from "../../components/watch/GlobalVideoPlayer";
import { NowPlayingColumn } from "../../components/music/player/NowPlayingColumn";
import type { SongItem } from "../../types/music";
import type { VideoSummary } from "../../types/video";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockPrefetchStreamInfo = vi.fn();
const mockResolveStreamInfo = vi.fn();
vi.mock("../streamResolution", () => ({
  prefetchStreamInfo: (...args: unknown[]) => mockPrefetchStreamInfo(...args),
  resolveStreamInfo: (...args: unknown[]) => mockResolveStreamInfo(...args),
}));

const mockSearchMusicTyped = vi.fn();
vi.mock("../api/music", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/music")>();
  return {
    ...actual,
    searchMusicTyped: (...args: unknown[]) => mockSearchMusicTyped(...args),
    getMusicStream: vi.fn(() => Promise.reject(new Error("stub"))),
  };
});

vi.mock("../api/settings", () => ({
  getAllSettings: vi.fn(() => Promise.resolve({})),
  setSetting: vi.fn(() => Promise.resolve()),
}));

vi.mock("../../components/accessibility/SensoryAdvisory", () => ({ SensoryAdvisory: () => null }));
vi.mock("../../components/watch/FlowPlayerCore", () => ({
  FlowPlayerCore: () => createElement("div", { "data-testid": "flow-player-core" }),
}));
vi.mock("../../components/watch/FullscreenPanelHost", () => ({ FullscreenPanelHost: () => null }));
vi.mock("../useMediaSessionMetadata", () => ({ useMediaSessionMetadata: vi.fn() }));
vi.mock("../useElementSize", () => ({ useElementSize: () => ({ width: 600, height: 800 }) }));

const sampleVideo: VideoSummary = {
  id: "vid-audio-only",
  title: "Video",
  channelName: "Channel",
  durationSeconds: 200,
};

const sampleTrack: SongItem = {
  id: "song-ao-1",
  videoId: "song-ao-1",
  title: "Midnight City",
  artists: [{ id: "art-1", name: "M83" }],
  album: { id: "alb-1", name: "Hurry Up" },
  duration: 243,
  musicVideoType: "MUSIC_VIDEO_TYPE_ATV",
  thumbnail: "https://example.com/cover.jpg",
  explicit: false,
  playlistId: null,
  params: null,
};

const omvTrack: SongItem = {
  ...sampleTrack,
  id: "omv-ao-1",
  videoId: "omv-ao-1",
  musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
};

describe("Audio-only mode (persisted, unmounts video while music plays, no video preload)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    clearOfficialVideoCache();
    mockPrefetchStreamInfo.mockReset();
    mockResolveStreamInfo.mockReset();
    mockSearchMusicTyped.mockReset();
    useAppSettingsStore.setState((s) => ({
      ...s,
      values: {
        ...s.values,
        [SETTINGS.AUDIO_ONLY_MODE]: "false",
        [SETTINGS.MUSIC_VIDEO_FIRST_ENABLED]: "true",
        [SETTINGS.MUSIC_ANIMATED_ARTWORK]: "true",
      },
    }));
    useLikesStore.setState({ items: [], loaded: true });
    usePlayerStore.getState().clearQueue();
    useMusicPlayerStore.getState().dismiss();
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it("evaluates unmount and preload policies accurately", () => {
    expect(shouldUnmountVideoElement(false, true)).toBe(false);
    expect(shouldUnmountVideoElement(true, false)).toBe(false);
    expect(shouldUnmountVideoElement(true, true)).toBe(true);

    expect(shouldAllowVideoPreload(false)).toBe(true);
    expect(shouldAllowVideoPreload(true)).toBe(false);
  });

  it("persists Audio-only toggle and exits active official video seamlessly back to audio", async () => {
    const playAudioSpy = vi.spyOn(musicAudioEngine, "play").mockImplementation(() => Promise.resolve());
    const seekAudioSpy = vi.spyOn(musicAudioEngine, "seek").mockImplementation(() => {});
    const pauseVideoSpy = vi.fn();
    const unregister = registerOfficialVideoController({
      play: vi.fn(() => Promise.resolve()),
      pause: pauseVideoSpy,
      seek: vi.fn(),
      setVolume: vi.fn(),
      setMuted: vi.fn(),
      getCurrentTime: () => 55,
      getDuration: () => 243,
    });

    useMusicPlayerStore.setState({
      currentTrack: sampleTrack,
      queue: [sampleTrack],
      currentIndex: 0,
      isPlaying: true,
      progress: 55,
      videoMode: true,
      officialVideoId: "mv-ao-1",
      officialVideoResolution: { status: "available", videoId: "mv-ao-1", video: omvTrack, reason: null },
    });

    await setAudioOnlyMode(true);
    unregister();

    expect(isAudioOnlyMode()).toBe(true);
    expect(useAppSettingsStore.getState().values[SETTINGS.AUDIO_ONLY_MODE]).toBe("true");
    expect(pauseVideoSpy).toHaveBeenCalledTimes(1);
    expect(seekAudioSpy).toHaveBeenCalledWith(55);
    expect(playAudioSpy).toHaveBeenCalledTimes(1);
    expect(useMusicPlayerStore.getState().videoMode).toBe(false);
    expect(useMusicPlayerStore.getState().officialVideoId).toBeNull();
    expect(useMusicPlayerStore.getState().isPlaying).toBe(true);

    // Refuses to enter official video while Audio-only is ON
    useMusicPlayerStore.getState().enterOfficialVideo("mv-ao-1");
    expect(useMusicPlayerStore.getState().videoMode).toBe(false);
    expect(useMusicPlayerStore.getState().toggleOfficialVideo()).toBe(false);

    await toggleAudioOnlyMode();
    expect(isAudioOnlyMode()).toBe(false);
  });

  it("prevents music-video-first routing when Audio-only mode is enabled", async () => {
    expect(shouldWatchSong(omvTrack)).toBe(true);
    await setAudioOnlyMode(true);
    expect(shouldWatchSong(omvTrack)).toBe(false);
  });

  it("fully unmounts GlobalVideoPlayer video element while music plays in Audio-only mode", async () => {
    usePlayerStore.setState({
      currentVideo: sampleVideo,
      queue: [sampleVideo],
      currentIndex: 0,
      videoPlayerMode: "pip",
    });
    useMusicPlayerStore.setState({
      currentTrack: sampleTrack,
      queue: [sampleTrack],
      currentIndex: 0,
      isPlaying: true,
    });

    act(() => {
      root.render(createElement(MemoryRouter, { initialEntries: ["/"] }, createElement(GlobalVideoPlayer)));
    });
    expect(host.querySelector('[data-testid="flow-player-core"]')).not.toBeNull();

    await act(async () => {
      await setAudioOnlyMode(true);
    });
    expect(host.querySelector('[data-testid="flow-player-core"]')).toBeNull();
    expect(host.querySelector('[data-flow-player-surface="video"]')).toBeNull();
    expect(host.querySelector("video")).toBeNull();
    expect(useMusicPlayerStore.getState().isPlaying).toBe(true);

    await act(async () => {
      await setAudioOnlyMode(false);
    });
    expect(host.querySelector('[data-testid="flow-player-core"]')).not.toBeNull();
  });

  it("unmounts OfficialVideoStage and AnimatedArtworkLoop in NowPlayingColumn and skips official video lookup", async () => {
    useMusicPlayerStore.setState({
      currentTrack: sampleTrack,
      queue: [sampleTrack],
      currentIndex: 0,
      isPlaying: true,
      videoMode: true,
      officialVideoId: "mv-ao-2",
    });

    await act(async () => {
      await setAudioOnlyMode(true);
    });

    act(() => {
      root.render(
        createElement(
          MemoryRouter,
          null,
          createElement(NowPlayingColumn, {
            track: sampleTrack,
            compact: false,
            artworkHidden: false,
            onOpenEqualizer: () => {},
          }),
        ),
      );
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.querySelector("video")).toBeNull();
    expect(host.querySelector('[data-official-video-stage="true"]')).toBeNull();
    expect(host.querySelector('[data-official-video-toggle="true"]')).toBeNull();
    expect(mockSearchMusicTyped).not.toHaveBeenCalled();
    expect(mockResolveStreamInfo).not.toHaveBeenCalled();
  });

  it("disables video stream preloading (prefetchStreamInfo) in usePlayerStore while Audio-only is ON", async () => {
    await setAudioOnlyMode(true);

    usePlayerStore.getState().setQueue([
      sampleVideo,
      { ...sampleVideo, id: "vid-next", title: "Next Video" },
    ], 0);
    usePlayerStore.getState().playNext();

    expect(mockPrefetchStreamInfo).not.toHaveBeenCalled();
  });
});
