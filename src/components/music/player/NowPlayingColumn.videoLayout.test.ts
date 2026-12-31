import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SongItem } from "../../../types/music";
import { SETTINGS } from "../../../lib/settings/schema";
import { useAppSettingsStore } from "../../../store/useAppSettingsStore";
import { useLikesStore } from "../../../store/useLikesStore";
import { useMusicPlayerStore } from "../../../store/useMusicPlayerStore";
import { NowPlayingColumn } from "./NowPlayingColumn";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockNavigate = vi.fn();
vi.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
}));

const mockElementSize = vi.fn(() => ({ width: 1500, height: 950 }));
vi.mock("../../../lib/useElementSize", () => ({
  useElementSize: () => mockElementSize(),
}));

vi.mock("../../../store/useDownloadsLibraryStore", () => ({
  useDownloadsLibraryStore: (selector: (state: unknown) => unknown) =>
    selector({
      load: vi.fn(),
      ensureLoaded: vi.fn(),
      records: [],
      downloadedIds: new Set<string>(),
      loaded: true,
      loading: false,
    }),
}));

// The stage never finishes resolving in these tests; it stays mounted, loading.
vi.mock("../../../lib/streamResolution", () => ({
  resolveStreamInfo: () => new Promise(() => undefined),
}));

const mockSetSetting = vi.fn(() => Promise.resolve());
vi.mock("../../../lib/api/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/api/db")>();
  return {
    ...actual,
    setSetting: (...args: unknown[]) => mockSetSetting(...(args as [])),
    getSetting: vi.fn(() => Promise.resolve(null)),
  };
});

const sampleTrack: SongItem = {
  id: "bad-company-1",
  title: "Bad Company",
  artists: [{ name: "Five Finger Death Punch", id: "UC-ffdp" }],
  album: { id: "album-1", name: "The Wrong Side of Heaven" },
  duration: 243,
  musicVideoType: null,
  thumbnail: "https://example.com/cover.jpg",
  explicit: false,
  videoId: "bad-company-1",
  playlistId: null,
  params: null,
};

function setSlidPref(value: string) {
  useAppSettingsStore.setState((state) => ({
    values: { ...state.values, [SETTINGS.MUSIC_VIDEO_SLID_LAYOUT]: value },
  }));
}

describe("NowPlayingColumn slid video layout", () => {
  let host: HTMLDivElement;
  let root: Root;

  const render = () => {
    act(() => {
      root.render(
        createElement(NowPlayingColumn, {
          track: sampleTrack,
          compact: false,
          artworkHidden: false,
          onOpenEqualizer: vi.fn(),
        }),
      );
    });
  };

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    mockNavigate.mockClear();
    mockSetSetting.mockClear();
    mockElementSize.mockReturnValue({ width: 1500, height: 950 });
    setSlidPref("true");

    useLikesStore.setState({ items: [], loaded: true, load: vi.fn() });
    useMusicPlayerStore.setState({
      isBuffering: false,
      loadingStreamId: null,
      closeOverlay: vi.fn(),
      videoMode: true,
      officialVideoId: "official-vid-1",
      queueSource: null,
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.clearAllMocks();
  });

  it("floats the sharp cover beside the video by default, with controls spanning the stage row", () => {
    render();

    const row = host.querySelector<HTMLElement>("[data-video-arrangement='slid']");
    expect(row).not.toBeNull();
    expect(row?.style.width).toBe("1500px");

    const cover = host.querySelector<HTMLElement>("[data-slid-cover='true']");
    expect(cover).not.toBeNull();
    expect(cover?.style.width).toBe("450px");
    const coverImg = cover?.querySelector("img");
    expect(coverImg?.className).toContain("object-contain");

    const videoPanel = host.querySelector<HTMLElement>("[data-slid-video='true']");
    expect(videoPanel?.style.width).toBe("1018px");
    expect(videoPanel?.querySelector("[data-official-video-stage='true']")).not.toBeNull();

    // Elongation: the reserved controls take the stage row's width and the
    // transport spreads instead of clustering in the center.
    const controls = host.querySelector<HTMLElement>("[data-player-controls-reserved='true']");
    expect(controls?.style.width).toBe(row?.style.width);
    expect(host.querySelector("[data-player-transport-spread='true']")).not.toBeNull();

    const toggle = host.querySelector<HTMLButtonElement>("[data-video-layout-toggle='true']");
    expect(toggle?.getAttribute("aria-pressed")).toBe("true");
    expect(toggle?.textContent).toContain("Cover + Video");
  });

  it("keeps today's centered stage and centered controls when the preference is off", () => {
    setSlidPref("false");
    render();

    expect(host.querySelector("[data-video-arrangement='slid']")).toBeNull();
    expect(host.querySelector("[data-official-video-stage='true']")).not.toBeNull();

    const controls = host.querySelector<HTMLElement>("[data-player-controls-reserved='true']");
    expect(controls?.style.width).toBe("");
    expect(controls?.className).toContain("max-w-2xl");
    expect(host.querySelector("[data-player-transport-spread='true']")).toBeNull();

    const toggle = host.querySelector<HTMLButtonElement>("[data-video-layout-toggle='true']");
    expect(toggle?.getAttribute("aria-pressed")).toBe("false");
    expect(toggle?.textContent).toContain("Centered");
  });

  it("falls back to pure centered on a narrow window even with the preference on", () => {
    mockElementSize.mockReturnValue({ width: 700, height: 950 });
    render();

    expect(host.querySelector("[data-video-arrangement='slid']")).toBeNull();
    expect(host.querySelector("[data-official-video-stage='true']")).not.toBeNull();
    const controls = host.querySelector<HTMLElement>("[data-player-controls-reserved='true']");
    expect(controls?.style.width).toBe("");
    expect(host.querySelector("[data-player-transport-spread='true']")).toBeNull();
  });

  it("leaves art-only tracks exactly as they are", () => {
    useMusicPlayerStore.setState({ videoMode: false, officialVideoId: null });
    render();

    expect(host.querySelector("[data-video-arrangement='slid']")).toBeNull();
    expect(host.querySelector("[data-official-video-stage='true']")).toBeNull();
    expect(host.querySelector("[data-video-layout-toggle='true']")).toBeNull();
    const art = host.querySelector("[data-sensory-artwork='true'] img");
    expect(art?.className).toContain("object-cover");
  });

  it("persists the choice when the layout toggle is clicked", async () => {
    render();

    const toggle = host.querySelector<HTMLButtonElement>("[data-video-layout-toggle='true']");
    expect(toggle).not.toBeNull();

    await act(async () => {
      toggle?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    expect(useAppSettingsStore.getState().values[SETTINGS.MUSIC_VIDEO_SLID_LAYOUT]).toBe("false");
    expect(mockSetSetting).toHaveBeenCalledWith(SETTINGS.MUSIC_VIDEO_SLID_LAYOUT, "false");
    // And the stage reverts to centered in place.
    expect(host.querySelector("[data-video-arrangement='slid']")).toBeNull();
    expect(host.querySelector("[data-official-video-stage='true']")).not.toBeNull();
  });
});
