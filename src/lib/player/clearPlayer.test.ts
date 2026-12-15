import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearPlayer, hasClearablePlayback, PLAYER_CLEARED_EVENT } from "./clearPlayer";
import { useMixedMediaQueueStore } from "../mixedMediaQueue";
import { registerOfficialVideoController } from "../officialVideoPlayback";
import { musicAudioEngine } from "../audio/musicAudioEngine";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";
import { usePlayerStore } from "../../store/usePlayerStore";
import { GlobalVideoPlayer } from "../../components/watch/GlobalVideoPlayer";
import { QueuePanel } from "../../components/player/QueuePanel";
import PlayerHub from "../../pages/PlayerHub";
import type { SongItem } from "../../types/music";
import type { VideoSummary } from "../../types/video";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../../components/accessibility/SensoryAdvisory", () => ({ SensoryAdvisory: () => null }));
vi.mock("../../components/watch/FlowPlayerCore", () => ({
  FlowPlayerCore: () => createElement("div", { "data-testid": "flow-player-core" }),
}));
vi.mock("../../components/watch/FullscreenPanelHost", () => ({ FullscreenPanelHost: () => null }));
vi.mock("../../lib/useMediaSessionMetadata", () => ({ useMediaSessionMetadata: vi.fn() }));
vi.mock("../../lib/streamResolution", () => ({ prefetchStreamInfo: vi.fn() }));
vi.mock("../../components/radio/GeniusControls", () => ({ GeniusControls: () => null }));

const sampleVideo: VideoSummary = {
  id: "vid-1",
  title: "Sample Video",
  channelName: "Channel",
  durationSeconds: 180,
};

const sampleTrack: SongItem = {
  id: "song-1",
  videoId: "song-1",
  title: "Sample Track",
  artists: [{ id: "art-1", name: "Artist" }],
  album: null,
  duration: 210,
  musicVideoType: "MUSIC_VIDEO_TYPE_ATV",
  thumbnail: "https://example.com/art.jpg",
  explicit: false,
  playlistId: null,
  params: null,
};

describe("clearPlayer (explicit queue + playback clear for video and music)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    if (typeof globalThis.ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    useMixedMediaQueueStore.getState().stop();
    usePlayerStore.getState().clearQueue();
    useMusicPlayerStore.getState().dismiss();
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it("clears both video and music playback, queues, mixed queue, and stops audio/video controllers", () => {
    const stopAudioSpy = vi.spyOn(musicAudioEngine, "stop").mockImplementation(() => {});
    const pauseVideoSpy = vi.fn();
    const unregister = registerOfficialVideoController({
      play: vi.fn(() => Promise.resolve()),
      pause: pauseVideoSpy,
      seek: vi.fn(),
      setVolume: vi.fn(),
      setMuted: vi.fn(),
      getCurrentTime: () => 42,
      getDuration: () => 210,
    });

    usePlayerStore.setState({
      currentVideo: sampleVideo,
      queue: [sampleVideo, { ...sampleVideo, id: "vid-2", title: "Second" }],
      currentIndex: 0,
      isPlaying: true,
      currentTime: 25,
    });
    useMusicPlayerStore.setState({
      currentTrack: sampleTrack,
      queue: [sampleTrack, { ...sampleTrack, id: "song-2", videoId: "song-2" }],
      currentIndex: 0,
      isPlaying: true,
      progress: 42,
      videoMode: true,
      officialVideoId: "mv-1",
      viewState: "full",
    });
    useMixedMediaQueueStore.setState({
      queue: [{ kind: "video", id: "vid-1", summary: sampleVideo }],
      currentIndex: 0,
      active: true,
    });

    expect(hasClearablePlayback()).toBe(true);

    const clearedEventSpy = vi.fn();
    window.addEventListener(PLAYER_CLEARED_EVENT, clearedEventSpy);

    clearPlayer();

    window.removeEventListener(PLAYER_CLEARED_EVENT, clearedEventSpy);
    unregister();

    expect(clearedEventSpy).toHaveBeenCalledTimes(1);
    expect(stopAudioSpy).toHaveBeenCalledTimes(1);
    expect(pauseVideoSpy).toHaveBeenCalledTimes(1);

    const video = usePlayerStore.getState();
    expect(video.currentVideo).toBeNull();
    expect(video.queue).toEqual([]);
    expect(video.currentIndex).toBe(-1);
    expect(video.isPlaying).toBe(false);
    expect(video.currentTime).toBe(0);

    const music = useMusicPlayerStore.getState();
    expect(music.currentTrack).toBeNull();
    expect(music.queue).toEqual([]);
    expect(music.currentIndex).toBe(-1);
    expect(music.isPlaying).toBe(false);
    expect(music.videoMode).toBe(false);
    expect(music.officialVideoId).toBeNull();
    expect(music.viewState).toBe("dock");

    const mixed = useMixedMediaQueueStore.getState();
    expect(mixed.active).toBe(false);
    expect(mixed.queue).toEqual([]);
    expect(hasClearablePlayback()).toBe(false);
  });

  it("is reachable via explicit Clear player button in QueuePanel and clears both video and music", () => {
    usePlayerStore.setState({
      currentVideo: sampleVideo,
      queue: [sampleVideo],
      currentIndex: 0,
      isPlaying: true,
    });
    useMusicPlayerStore.setState({
      currentTrack: sampleTrack,
      queue: [sampleTrack],
      currentIndex: 0,
      isPlaying: false,
    });

    act(() => {
      root.render(createElement(MemoryRouter, null, createElement(QueuePanel)));
    });

    const clearBtn = host.querySelector<HTMLButtonElement>('button[data-clear-player="true"]');
    expect(clearBtn).not.toBeNull();
    expect(clearBtn?.disabled).toBe(false);

    act(() => {
      clearBtn?.click();
    });

    expect(usePlayerStore.getState().currentVideo).toBeNull();
    expect(usePlayerStore.getState().queue).toEqual([]);
    expect(useMusicPlayerStore.getState().currentTrack).toBeNull();
    expect(useMusicPlayerStore.getState().queue).toEqual([]);
  });

  it("is reachable via explicit Clear player button in PlayerHub and disabled when empty", () => {
    useMusicPlayerStore.setState({
      currentTrack: sampleTrack,
      queue: [sampleTrack],
      currentIndex: 0,
      isPlaying: false,
    });

    act(() => {
      root.render(createElement(MemoryRouter, null, createElement(PlayerHub)));
    });

    const clearBtn = host.querySelector<HTMLButtonElement>('button[data-clear-player="true"]');
    expect(clearBtn).not.toBeNull();
    expect(clearBtn?.disabled).toBe(false);

    act(() => {
      clearBtn?.click();
    });

    expect(useMusicPlayerStore.getState().currentTrack).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('button[data-clear-player="true"]')?.disabled).toBe(true);
  });

  it("moves off /watch/:id to /player on explicit clearPlayer() so Watch does not auto-reload", () => {
    let currentPath = "";
    function PathProbe() {
      currentPath = useLocation().pathname;
      return null;
    }

    usePlayerStore.setState({
      currentVideo: sampleVideo,
      queue: [sampleVideo],
      currentIndex: 0,
      videoPlayerMode: "watch",
      isPlaying: true,
    });

    act(() => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/watch/vid-1"] },
          createElement(PathProbe),
          createElement(GlobalVideoPlayer),
        ),
      );
    });

    expect(currentPath).toBe("/watch/vid-1");

    act(() => {
      clearPlayer();
    });

    expect(currentPath).toBe("/player");
    expect(usePlayerStore.getState().currentVideo).toBeNull();
  });

  it("does NOT clear music queue or fire clearPlayer on normal overlay collapse (deliberate only, never nav)", () => {
    const clearedEventSpy = vi.fn();
    window.addEventListener(PLAYER_CLEARED_EVENT, clearedEventSpy);

    useMusicPlayerStore.setState({
      currentTrack: sampleTrack,
      queue: [sampleTrack],
      currentIndex: 0,
      isPlaying: true,
      viewState: "full",
    });

    useMusicPlayerStore.getState().closeOverlay();

    window.removeEventListener(PLAYER_CLEARED_EVENT, clearedEventSpy);
    expect(clearedEventSpy).not.toHaveBeenCalled();
    expect(useMusicPlayerStore.getState().currentTrack?.id).toBe("song-1");
    expect(useMusicPlayerStore.getState().queue).toHaveLength(1);
    expect(useMusicPlayerStore.getState().isPlaying).toBe(true);
  });
});
