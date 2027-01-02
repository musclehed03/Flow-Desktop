import { act, createElement, useCallback, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no Element.scrollTo; the list's scroll memory calls it on mount.
Element.prototype.scrollTo = () => undefined;

/**
 * Render-count harness for the big-playlist page (Sonja's ~375-episode Shawn Ryan playlist).
 *
 * The page (PlaylistDetailsPage) is not rendered here; a driver reproduces its data flow with
 * the real hooks (useDebounce, useMultiSelect, filterVideosBySearch, sortPlaylistVideos) and
 * feeds PlaylistSortableList exactly the props the page feeds it. The one variable is the
 * page's callback discipline, which is the suspected disease:
 *  - churn:  onPlay is a fresh closure and removeFromPlaylist a fresh object on every render
 *            (what PlaylistDetailsPage does today — verified in its source, zero useCallback).
 *  - stable: the same handlers behind useCallback/useMemo (what App.tsx already does for the
 *            very same props, per its own comment about React.memo(VideoCard)).
 * The metric is invocations of the (memoized) VideoCard stub: how many heavy rows actually
 * re-render per filter keystroke / selection toggle / unrelated page re-render.
 */
const renders = vi.hoisted(() => ({ count: 0 }));

vi.mock("../video/VideoCard", async () => {
  const { memo, createElement: ce } = await import("react");
  const CountingCard = (props: { video: { id: string; title: string } }) => {
    renders.count += 1;
    return ce("div", { "data-video-card": props.video.id }, props.video.title);
  };
  // The real VideoCard is React.memo(VideoCardGate); the stub keeps the memo so prop
  // identity is what decides renders, exactly as in the app.
  return { VideoCard: memo(CountingCard) };
});

import { PlaylistSortableList } from "./PlaylistSortableList";
import { filterVideosBySearch } from "../../lib/playlistSearch";
import { sortPlaylistVideos } from "../../lib/playlistSort";
import { useDebounce } from "../../lib/useDebounce";
import { useMultiSelect } from "../../lib/useMultiSelect";
import { getString } from "../../lib/i18n/index";
import type { SavedItem } from "../../lib/saveToast";
import type { VideoSummary } from "../../types/video";

const ROWS = 375;

const VIDEOS: VideoSummary[] = Array.from({ length: ROWS }, (_, i) => ({
  id: `ep-${i + 1}`,
  title: `Shawn Ryan Show Episode ${i + 1}`,
  channelName: "Shawn Ryan Show",
  thumbnailUrl: null,
  durationSeconds: 3600,
}));

function Driver({ churn }: { churn: boolean }) {
  const [searchQuery, setSearchQuery] = useState("");
  const appliedSearch = useDebounce(searchQuery, 150);
  const [tick, setTick] = useState(0);

  const displayVideos = useMemo(() => sortPlaylistVideos(VIDEOS, "manual", false), []);
  const shownVideos = useMemo(
    () => filterVideosBySearch(displayVideos, appliedSearch),
    [displayVideos, appliedSearch],
  );
  const shownIds = useMemo(() => shownVideos.map((video) => video.id), [shownVideos]);
  const selection = useMultiSelect(shownIds);

  const playStable = useCallback((_video: VideoSummary) => undefined, []);
  const removeStable = useMemo(
    () => ({
      label: "Remove from playlist",
      onRemove: (_video: VideoSummary, _item: SavedItem) => undefined,
    }),
    [],
  );
  const noop = useCallback(() => undefined, []);

  // The page's current discipline, reproduced at the prop boundary: a fresh onPlay closure
  // and a fresh removeFromPlaylist object on every render.
  const onPlay = churn ? (video: VideoSummary) => playStable(video) : playStable;
  const removeFromPlaylist = churn
    ? { label: "Remove from playlist", onRemove: (video: VideoSummary, item: SavedItem) => removeStable.onRemove(video, item) }
    : removeStable;

  return createElement(
    "div",
    { "data-tick": tick },
    createElement(
      "button",
      { "data-driver-tick": true, onClick: () => setTick((value) => value + 1) },
      "tick",
    ),
    createElement(PlaylistSortableList, {
      videos: displayVideos,
      displayVideos: shownVideos,
      sortOrder: "manual",
      sortOptions: ["manual"],
      onSortChange: noop,
      searchQuery,
      onSearchChange: setSearchQuery,
      onReorder: noop,
      onPlay,
      removeFromPlaylist,
      selecting: selection.selecting,
      selectedIds: selection.selectedIds,
      onToggleSelected: selection.toggle,
      onStartSelecting: selection.start,
    }),
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("PlaylistSortableList render counts at 375 rows", () => {
  let host: HTMLDivElement;
  let root: Root;

  const render = (churn: boolean) =>
    act(() => {
      root.render(createElement(MemoryRouter, null, createElement(Driver, { churn })));
    });

  const buttonByLabel = (label: string) =>
    [...host.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === label);

  const setInput = (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };

  /** Opens the in-list search and lets the path switch (sortable -> selectable) settle. */
  const openSearch = async () => {
    await act(async () => {
      buttonByLabel(getString("playlist_search_in"))?.click();
    });
    renders.count = 0;
  };

  /** Types one keystroke whose query still matches every row; returns renders per pass. */
  const keystroke = async () => {
    const input = host.querySelector("input")!;
    await act(async () => {
      setInput(input, "episode");
    });
    const firstPass = renders.count;
    await act(async () => {
      await sleep(250);
    });
    return { firstPass, total: renders.count };
  };

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    renders.count = 0;
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.clearAllMocks();
  });

  it("mounts every row once", () => {
    render(false);
    expect(renders.count).toBe(ROWS);
    expect(host.querySelectorAll("[data-video-card]").length).toBe(ROWS);
  });

  it("churn props (today's page): one filter keystroke re-renders every row, twice", async () => {
    render(true);
    await openSearch();
    const { firstPass, total } = await keystroke();
    console.log(`[harness] churn keystroke: firstPass=${firstPass} total=${total}`);
    expect(firstPass).toBeGreaterThanOrEqual(ROWS);
    expect(total).toBeGreaterThanOrEqual(ROWS * 2);
  });

  it("stable props: one filter keystroke re-renders no rows", async () => {
    render(false);
    await openSearch();
    const { firstPass, total } = await keystroke();
    console.log(`[harness] stable keystroke: firstPass=${firstPass} total=${total}`);
    expect(firstPass).toBe(0);
    expect(total).toBe(0);
  });

  it("churn props (today's page): one selection toggle re-renders every row before the ring can paint", async () => {
    render(true);
    await act(async () => {
      buttonByLabel(getString("playlist_select"))?.click();
    });
    renders.count = 0;
    const box = host.querySelectorAll('[role="checkbox"]')[10]!;
    await act(async () => {
      (box as HTMLElement).click();
    });
    console.log(`[harness] churn toggle: renders=${renders.count}`);
    expect(renders.count).toBeGreaterThanOrEqual(ROWS);
  });

  it("stable props: one selection toggle re-renders no rows", async () => {
    render(false);
    await act(async () => {
      buttonByLabel(getString("playlist_select"))?.click();
    });
    renders.count = 0;
    const box = host.querySelectorAll('[role="checkbox"]')[10]!;
    await act(async () => {
      (box as HTMLElement).click();
    });
    console.log(`[harness] stable toggle: renders=${renders.count}`);
    expect(renders.count).toBe(0);
    expect(box.getAttribute("aria-checked")).toBe("true");
  });

  it("churn props (today's page): an unrelated page re-render re-renders every sortable row", async () => {
    render(true);
    renders.count = 0;
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-driver-tick]")?.click();
    });
    console.log(`[harness] churn unrelated re-render (sortable): renders=${renders.count}`);
    expect(renders.count).toBeGreaterThanOrEqual(ROWS);
  });

  it("stable props: an unrelated page re-render re-renders no sortable rows", async () => {
    render(false);
    renders.count = 0;
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-driver-tick]")?.click();
    });
    console.log(`[harness] stable unrelated re-render (sortable): renders=${renders.count}`);
    expect(renders.count).toBe(0);
  });
});
