import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../lib/i18n";
import { formatTrackTooltip } from "../../lib/musicFormat";
import { tooltipTextFor } from "../../components/ui/GlobalTooltip";
import type { ArtistPageData } from "../../lib/useArtistPage";
import ArtistPage from "./ArtistPage";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const mockArtistData: ArtistPageData = {
  header: {
    id: "UCartist1",
    title: "Radiohead",
    thumbnail: null,
    subscriberCountText: "4.2M subscribers",
    monthlyListenerCount: "28M monthly listeners",
    isSubscribed: false,
  },
  topSongs: [
    {
      id: "song-1",
      videoId: "song-1",
      title: "Creep",
      artists: [{ id: "UCartist1", name: "Radiohead" }],
      album: null,
      duration: 238,
      musicVideoType: "MUSIC_VIDEO_TYPE_ATV",
      thumbnail: "",
      explicit: true,
      playlistId: null,
      params: null,
    },
    {
      id: "song-2",
      videoId: "song-2",
      title: "Karma Police",
      artists: [{ id: "UCartist1", name: "Radiohead" }],
      album: null,
      duration: 264,
      musicVideoType: "MUSIC_VIDEO_TYPE_ATV",
      thumbnail: "",
      explicit: false,
      playlistId: null,
      params: null,
    },
  ],
  topSongsMore: null,
  albums: [],
  albumsMore: null,
  singles: [],
  singlesMore: null,
  videos: [],
  related: [],
  featuredOn: [],
  about: "Short bio.",
  aboutLinks: [],
  shuffle: null,
  radio: null,
};

vi.mock("../../lib/useArtistPage", () => ({
  useArtistPage: () => ({
    data: mockArtistData,
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}));

vi.mock("../../lib/useArtistInsights", () => ({
  useArtistInsights: () => null,
  artistListeningLine: () => "",
}));

vi.mock("../../lib/useProxiedImageUrl", () => ({
  useProxiedImageUrl: () => null,
}));

vi.mock("../../lib/useDominantColor", () => ({
  useDominantColor: () => null,
  extractDominantColorFromImage: () => null,
}));

vi.mock("../../lib/aiList/useAiList", () => ({
  useAiListMatcher: () => ({ isOnMusicList: () => false }),
  useAiMusicVerdict: () => "none",
  allowAiChannel: vi.fn(),
}));

describe("formatTrackTooltip", () => {
  it("separates number, title, explicit marker, and artist cleanly", () => {
    expect(
      formatTrackTooltip({
        number: 1,
        title: "Creep",
        explicit: true,
        explicitLabel: "Explicit",
        artist: "Radiohead",
      }),
    ).toBe("1. Creep · Explicit · Radiohead");
  });

  it("omits missing optional parts without leaving stray separators", () => {
    expect(formatTrackTooltip({ number: 2, title: "Karma Police", explicit: false, artist: "Radiohead" }))
      .toBe("2. Karma Police · Radiohead");
    expect(formatTrackTooltip({ title: "Instrumental", explicit: false, artist: "" }))
      .toBe("Instrumental");
  });
});

describe("ArtistPage layout, outlines, and track tooltips", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("applies artist-page scope, scroll-clear bottom padding, flattened decorative rings, and separated track tooltips", () => {
    act(() => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/music/artist/UCartist1"] },
          createElement(
            Routes,
            null,
            createElement(Route, { path: "/music/artist/:artistId", element: createElement(ArtistPage) }),
          ),
        ),
      );
    });

    const pageRoot = host.querySelector<HTMLElement>('[data-artist-page="true"]');
    expect(pageRoot).not.toBeNull();

    const main = pageRoot?.querySelector("main");
    expect(main?.className).toContain("pb-app-chrome");

    // Hero avatar has no decorative ring-4 while action buttons keep focus-visible rings.
    const header = pageRoot?.querySelector("header");
    expect(header?.innerHTML).not.toContain("ring-4");
    const heroButtons = [...(header?.querySelectorAll("button") ?? [])];
    expect(heroButtons.length).toBeGreaterThan(0);
    for (const button of heroButtons) {
      expect(button.className).toContain("focus-visible:ring-2");
    }

    // Non-expandable About renders as a non-button container (no spurious button outline).
    const aboutSection = pageRoot?.querySelector('[data-artist-section="about"]');
    expect(aboutSection?.querySelector("button")).toBeNull();

    // Popular track rows expose properly separated tooltips (number, title, explicit, artist).
    const rows = [...(pageRoot?.querySelectorAll<HTMLElement>('[data-artist-section="popular"] [role="button"]') ?? [])];
    expect(rows).toHaveLength(2);
    expect(tooltipTextFor(rows[0]!)).toBe("1. Creep · Explicit · Radiohead");
    expect(tooltipTextFor(rows[1]!)).toBe("2. Karma Police · Radiohead");
  });
});
