import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SongItem } from "../../../types/music";
import { clearOfficialVideoCache } from "../../../lib/officialVideo";
import { registerOfficialVideoController } from "../../../lib/officialVideoPlayback";
import { applyMusicKeyAction } from "../../../lib/musicKeyActions";
import { musicPlayerKeyAction } from "../../../lib/musicPlayerKeys";
import { useLikesStore } from "../../../store/useLikesStore";
import { useMusicPlayerStore } from "../../../store/useMusicPlayerStore";
import { GlobalTooltip } from "../../ui/GlobalTooltip";
import { NowPlayingColumn } from "./NowPlayingColumn";
import { OfficialVideoToggle } from "./OfficialVideoToggle";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockNavigate = vi.fn();
vi.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock("../../../lib/useElementSize", () => ({
  useElementSize: () => ({ width: 600, height: 800 }),
}));

const mockSearchMusicTyped = vi.fn();
vi.mock("../../../lib/api/music", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/api/music")>();
  return {
    ...actual,
    searchMusicTyped: (...args: unknown[]) => mockSearchMusicTyped(...args),
    getMusicStream: vi.fn(() => Promise.reject(new Error("stub"))),
  };
});

const mockResolveStreamInfo = vi.fn();
vi.mock("../../../lib/streamResolution", () => ({
  resolveStreamInfo: (...args: unknown[]) => mockResolveStreamInfo(...args),
}));

vi.mock("../../../store/useDownloadsLibraryStore", () => {
  const state = {
    load: vi.fn(),
    ensureLoaded: vi.fn(),
    records: [],
    downloadedIds: new Set<string>(),
    loaded: true,
    loading: false,
  };
  const hook = Object.assign((selector: (s: typeof state) => unknown) => selector(state), {
    getState: () => state,
  });
  return { useDownloadsLibraryStore: hook };
});

const trackOne: SongItem = {
  id: "track-1",
  videoId: "track-1",
  title: "Blinding Lights",
  artists: [{ name: "The Weeknd", id: "UC-weeknd" }],
  album: { id: "alb-1", name: "After Hours" },
  duration: 202,
  musicVideoType: "MUSIC_VIDEO_TYPE_ATV",
  thumbnail: "https://example.com/cover.jpg",
  explicit: false,
  playlistId: null,
  params: null,
};

const trackTwo: SongItem = {
  ...trackOne,
  id: "track-2",
  videoId: "track-2",
  title: "Save Your Tears",
};

const omvTrack: SongItem = {
  ...trackOne,
  id: "omv-1",
  videoId: "omv-1",
  title: "Blinding Lights (Official Video)",
  musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
  duration: 263,
};

const flushMicrotasks = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

describe("OfficialVideoToggle & NowPlaying in-place switching", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    clearOfficialVideoCache();
    mockSearchMusicTyped.mockReset();
    mockResolveStreamInfo.mockReset();
    mockResolveStreamInfo.mockResolvedValue({
      streamId: "s1",
      localUrl: "http://127.0.0.1:9999/video.mp4",
      expiresAt: "",
      variants: [
        {
          id: "v1",
          localUrl: "http://127.0.0.1:9999/video.mp4",
          qualityLabel: "720p",
          isDefault: true,
          isPlayable: true,
          hasAudio: true,
          isVideoOnly: false,
          deliveryMethod: "progressive",
        },
      ],
      captions: [],
      audioTracks: [],
    });

    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    useLikesStore.setState({ items: [], loaded: true, load: vi.fn() });
    useMusicPlayerStore.setState({
      currentTrack: trackOne,
      queue: [trackOne, trackTwo],
      currentIndex: 0,
      queueSource: "After Hours",
      progress: 64,
      duration: 202,
      isPlaying: true,
      isBuffering: false,
      loadingStreamId: null,
      videoMode: false,
      officialVideoAuto: false,
      officialVideoId: null,
      officialVideoResolution: null,
      closeOverlay: vi.fn(),
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("renders a pill with icon + text in a reserved slot outside the artwork container (no-cover)", () => {
    act(() => {
      root.render(
        createElement(NowPlayingColumn, {
          track: omvTrack,
          compact: false,
          artworkHidden: false,
          onOpenEqualizer: vi.fn(),
        }),
      );
    });

    const slot = host.querySelector<HTMLElement>("[data-official-video-slot='true']");
    const pill = host.querySelector<HTMLButtonElement>("[data-official-video-toggle='true']");
    const artwork = host.querySelector<HTMLElement>("img[alt='Blinding Lights (Official Video)']");

    expect(slot).not.toBeNull();
    expect(pill).not.toBeNull();
    expect(slot?.contains(pill)).toBe(true);
    expect(artwork?.parentElement?.contains(pill)).toBe(false);
    expect(pill?.querySelector("svg")).not.toBeNull();
    expect(pill?.textContent).toContain("Official Video");
    expect(pill?.dataset.videoState).toBe("available");
    expect(pill?.getAttribute("title")).toBeNull();
  });

  it("shows gray outline + tooltip explaining why when only a lyric video is found, and stays inert on click", async () => {
    mockSearchMusicTyped.mockResolvedValue({
      sections: [
        {
          title: "Videos",
          items: [
            {
              type: "song",
              ...trackOne,
              id: "lyric-1",
              videoId: "lyric-1",
              title: "Blinding Lights (Official Lyric Video)",
              musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
            },
          ],
        },
      ],
      continuation: null,
    });

    act(() => {
      root.render(createElement(OfficialVideoToggle, { track: trackOne }));
    });
    await flushMicrotasks();

    const pill = host.querySelector<HTMLButtonElement>("[data-official-video-toggle='true']");
    expect(pill?.dataset.videoState).toBe("unavailable");
    expect(pill?.getAttribute("aria-disabled")).toBe("true");
    expect(pill?.textContent).toContain("No Official Video");
    expect(pill?.dataset.tooltip).toBe("Official video unavailable");
    expect(pill?.dataset.tooltipDetail).toMatch(/lyric/i);

    act(() => {
      pill?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    expect(useMusicPlayerStore.getState().videoMode).toBe(false);
    expect(useMusicPlayerStore.getState().officialVideoId).toBeNull();
  });

  it("toggles in place keeping the exact same queue, index, and playback position, and switches back cleanly", async () => {
    let videoTime = 82;
    const unregister = registerOfficialVideoController({
      play: vi.fn(),
      pause: vi.fn(),
      seek: (s) => { videoTime = s; },
      setVolume: vi.fn(),
      setMuted: vi.fn(),
      getCurrentTime: () => videoTime,
      getDuration: () => 263,
    });

    act(() => {
      root.render(createElement(OfficialVideoToggle, { track: omvTrack }));
    });

    const pill = host.querySelector<HTMLButtonElement>("[data-official-video-toggle='true']")!;
    expect(pill.dataset.videoState).toBe("available");
    expect(pill.getAttribute("aria-pressed")).toBe("false");

    // Enter official video mode in place
    act(() => {
      pill.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    const afterEnter = useMusicPlayerStore.getState();
    expect(afterEnter.videoMode).toBe(true);
    expect(afterEnter.officialVideoId).toBe("omv-1");
    expect(afterEnter.queue).toEqual([trackOne, trackTwo]);
    expect(afterEnter.currentIndex).toBe(0);
    expect(afterEnter.queueSource).toBe("After Hours");
    expect(afterEnter.progress).toBe(0); // Sonja 2026-12-15: official video opens from beginning
    expect(pill.dataset.videoState).toBe("active");
    expect(pill.getAttribute("aria-pressed")).toBe("true");
    expect(pill.textContent).toContain("Official Video · On");

    // Return to audio at the video's current position
    act(() => {
      pill.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    const afterExit = useMusicPlayerStore.getState();
    expect(afterExit.videoMode).toBe(false);
    expect(afterExit.officialVideoId).toBeNull();
    expect(afterExit.queue).toEqual([trackOne, trackTwo]);
    expect(afterExit.currentIndex).toBe(0);
    expect(afterExit.progress).toBe(82);

    unregister();
  });

  it("supports keyboard shortcut V to toggle official video in place", () => {
    act(() => {
      root.render(createElement(OfficialVideoToggle, { track: omvTrack }));
    });

    const action = musicPlayerKeyAction(
      { key: "v", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false },
      10,
    );
    expect(action).toEqual({ kind: "toggle-official-video" });

    act(() => {
      applyMusicKeyAction(action!);
    });
    expect(useMusicPlayerStore.getState().videoMode).toBe(true);
    expect(useMusicPlayerStore.getState().officialVideoId).toBe("omv-1");

    act(() => {
      applyMusicKeyAction(action!);
    });
    expect(useMusicPlayerStore.getState().videoMode).toBe(false);
  });

  it("shows fast custom GlobalTooltip on keyboard focus for unavailable tracks", () => {
    vi.useFakeTimers();
    const localTrack: SongItem = { ...trackOne, id: "local_0123456789abcdef", videoId: "local_0123456789abcdef" };

    act(() => {
      root.render(
        createElement("div", null, createElement(GlobalTooltip), createElement(OfficialVideoToggle, { track: localTrack })),
      );
    });

    const pill = host.querySelector<HTMLButtonElement>("[data-official-video-toggle='true']")!;
    expect(pill.dataset.videoState).toBe("unavailable");

    act(() => {
      pill.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      vi.advanceTimersByTime(420);
    });

    const tooltip = document.getElementById("flow-global-tooltip");
    expect(tooltip).not.toBeNull();
    expect(tooltip?.textContent).toContain("Official video unavailable");
    expect(tooltip?.textContent).toMatch(/local/i);
  });
});
