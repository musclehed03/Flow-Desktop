import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePlayerStore } from "../../store/usePlayerStore";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { SETTING_DEFINITIONS_BY_KEY, SETTINGS } from "../settings/schema";
import { useWatchQueue } from "../useWatchQueue";
import { QueuePanel } from "../../components/player/QueuePanel";
import { WatchSidePanels } from "../../components/watch/WatchSidePanels";
import { MiniPlayerControls } from "../../components/player/MiniPlayerControls";
import PlayerHub from "../../pages/PlayerHub";
import type { VideoSummary } from "../../types/video";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../streamResolution", () => ({ prefetchStreamInfo: vi.fn() }));
vi.mock("../../components/radio/GeniusControls", () => ({ GeniusControls: () => null }));
vi.mock("../../components/visualizer/Visualizers", () => ({ VisualizerToggle: () => null }));

const video = (id: string, title = `Video ${id}`): VideoSummary => ({
  id,
  title,
  channelName: `Channel ${id}`,
  durationSeconds: 180,
});

describe("queue fixes", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    usePlayerStore.getState().clearQueue();
    useAppSettingsStore.setState({ values: {} });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  describe("watch-nav preserves manual queue", () => {
    it("preserves manually added videos across single-video watch navigation", () => {
      const store = usePlayerStore.getState();
      store.setQueue([video("a")], 0);
      store.addToQueue(video("q1"));
      store.addToQueue(video("q2"));

      store.openVideo(video("b"));
      expect(usePlayerStore.getState().queue.map((v) => v.id)).toEqual(["b", "q1", "q2"]);
      expect(usePlayerStore.getState().currentVideo?.id).toBe("b");
      expect(usePlayerStore.getState().currentIndex).toBe(0);

      // Navigating again still keeps the manual queue intact.
      usePlayerStore.getState().openVideo(video("c"));
      expect(usePlayerStore.getState().queue.map((v) => v.id)).toEqual(["c", "q1", "q2"]);
      expect(usePlayerStore.getState().currentVideo?.id).toBe("c");
    });

    it("preserves only manual additions when navigating away from a playlist", () => {
      const playlist = { id: "wl", title: "Watch Later", editable: true, reorderable: true };
      const store = usePlayerStore.getState();
      store.setQueue([video("w0"), video("w1"), video("w2")], 0, playlist);
      store.addToQueue(video("m1"));
      store.playVideoNext(video("m0"));

      store.openVideo(video("other"));
      expect(usePlayerStore.getState().queue.map((v) => v.id)).toEqual(["other", "m0", "m1"]);
      expect(usePlayerStore.getState().playlistContext).toBeNull();
    });

    it("deduplicates when navigating directly to a video already in the manual queue", () => {
      const store = usePlayerStore.getState();
      store.setQueue([video("a")], 0);
      store.addToQueue(video("q1"));
      store.addToQueue(video("q2"));

      store.openVideo(video("q1", "Rich Title q1"));
      expect(usePlayerStore.getState().queue.map((v) => v.id)).toEqual(["q1", "q2"]);
      expect(usePlayerStore.getState().currentVideo?.title).toBe("Rich Title q1");
    });

    it("preserves manual queue during route-driven useWatchQueue cold opens", () => {
      const store = usePlayerStore.getState();
      store.setQueue([video("a")], 0);
      store.addToQueue(video("q1"));

      function Harness({ id }: { id: string }) {
        useWatchQueue(id, null, 0, () => {});
        return null;
      }

      act(() => {
        root.render(createElement(Harness, { id: "cold-open" }));
      });

      expect(usePlayerStore.getState().currentVideo?.id).toBe("cold-open");
      expect(usePlayerStore.getState().queue.map((v) => v.id)).toEqual(["cold-open", "q1"]);
    });
  });

  describe("dismiss preserves manual queue", () => {
    it("stops active playback on dismiss while preserving upcoming manually queued items", () => {
      const store = usePlayerStore.getState();
      store.setQueue([video("a")], 0);
      store.addToQueue(video("q1"));
      store.addToQueue(video("q2"));
      store.setHandoffSilent(true);

      store.dismissVideoPlayer();

      const state = usePlayerStore.getState();
      expect(state.currentVideo).toBeNull();
      expect(state.isPlaying).toBe(false);
      expect(state.currentIndex).toBe(-1);
      expect(state.isHandoffSilent).toBe(false);
      expect(state.queue.map((v) => v.id)).toEqual(["q1", "q2"]);

      // Opening a new video afterwards keeps the preserved manual queue right after it.
      state.openVideo(video("b"));
      expect(usePlayerStore.getState().queue.map((v) => v.id)).toEqual(["b", "q1", "q2"]);
      expect(usePlayerStore.getState().currentIndex).toBe(0);
    });

    it("resumes preserved manual queue in the in-app mini player when another video is queued while idle", () => {
      const store = usePlayerStore.getState();
      store.setQueue([video("a")], 0);
      store.addToQueue(video("q1"));
      store.dismissVideoPlayer();

      usePlayerStore.getState().addToQueue(video("q2"));

      const state = usePlayerStore.getState();
      expect(state.queue.map((v) => v.id)).toEqual(["q1", "q2"]);
      expect(state.currentVideo?.id).toBe("q1");
      expect(state.currentIndex).toBe(0);
      expect(state.videoPlayerMode).toBe("pip");
    });

    it("leaves queue empty on dismiss when nothing was manually queued", () => {
      usePlayerStore.getState().setQueue([video("a"), video("b")], 0);
      usePlayerStore.getState().dismissVideoPlayer();
      expect(usePlayerStore.getState().queue).toEqual([]);
      expect(usePlayerStore.getState().currentVideo).toBeNull();
    });
  });

  describe("in-app mini player default (pop-out opt-in)", () => {
    it("defaults separate pop-out window and pop-out-on-minimize settings to false", () => {
      expect(SETTING_DEFINITIONS_BY_KEY.get(SETTINGS.PIP_SEPARATE_WINDOW)?.defaultValue).toBe("false");
      expect(SETTING_DEFINITIONS_BY_KEY.get(SETTINGS.PIP_ON_MINIMIZE)?.defaultValue).toBe("false");
    });
  });

  describe("surface Up Next", () => {
    it("renders an Up next header in QueuePanel before upcoming items and autoplay preview when at end", () => {
      usePlayerStore.getState().setQueue([video("a")], 0);
      usePlayerStore.getState().addToQueue(video("q1", "Next Queued"));

      act(() => {
        root.render(createElement(MemoryRouter, null, createElement(QueuePanel)));
      });

      const header = host.querySelector('[data-queue-up-next-header="true"]');
      expect(header).not.toBeNull();
      expect(header?.textContent).toContain("Up next");
      expect(header?.textContent).toContain("1");

      // When at end of queue with an autoplay candidate, surface the Up next autoplay row.
      act(() => {
        usePlayerStore.getState().setQueue([video("solo")], 0);
        usePlayerStore.getState().setAutoplayCandidates([video("auto1", "Autoplay Pick")]);
      });

      const autoplaySection = host.querySelector('[data-queue-up-next-autoplay="true"]');
      expect(autoplaySection).not.toBeNull();
      expect(autoplaySection?.textContent).toContain("Up next");
      expect(autoplaySection?.textContent).toContain("Autoplay Pick");
    });

    it("surfaces a compact Up next banner in WatchSidePanels when queue panel is closed", () => {
      usePlayerStore.getState().setQueue([video("a")], 0);
      usePlayerStore.getState().addToQueue(video("q1", "Queued Next"));
      usePlayerStore.getState().setIsQueuePanelOpen(false);

      act(() => {
        root.render(
          createElement(
            MemoryRouter,
            null,
            createElement(WatchSidePanels, {
              videoId: "a",
              chat: null,
              commentsAvailable: false,
              chapters: [],
              autoChapters: false,
            }),
          ),
        );
      });

      const banner = host.querySelector<HTMLButtonElement>('[data-watch-up-next="true"]');
      expect(banner).not.toBeNull();
      expect(banner?.textContent).toContain("Up next");
      expect(banner?.textContent).toContain("Queued Next");

      act(() => {
        banner?.click();
      });
      expect(usePlayerStore.getState().isQueuePanelOpen).toBe(true);
    });

    it("surfaces Up next in MiniPlayerControls and expands queue on click", () => {
      usePlayerStore.getState().setQueue([video("a")], 0);
      usePlayerStore.getState().addToQueue(video("q1", "Mini Next"));
      usePlayerStore.getState().setIsQueuePanelOpen(false);
      usePlayerStore.getState().enterVideoPip("auto");

      const expandSpy = vi.fn();
      window.addEventListener("flow-video-expand-request", expandSpy);

      act(() => {
        root.render(
          createElement(MiniPlayerControls, {
            containerRef: createRef<HTMLDivElement>(),
            isPlaying: true,
            duration: 180,
            seekIntervalSeconds: 10,
            shouldShowControls: true,
            togglePlay: () => {},
            seekTo: () => {},
            showSkipControls: true,
            showNextPrevControls: true,
            isFullscreen: false,
            toggleFullscreen: () => {},
          }),
        );
      });

      const miniUpNext = host.querySelector<HTMLButtonElement>('[data-mini-up-next="true"]');
      expect(miniUpNext).not.toBeNull();
      expect(miniUpNext?.textContent).toContain("Up next");
      expect(miniUpNext?.textContent).toContain("Mini Next");

      act(() => {
        miniUpNext?.click();
      });

      window.removeEventListener("flow-video-expand-request", expandSpy);
      expect(usePlayerStore.getState().isQueuePanelOpen).toBe(true);
      expect(expandSpy).toHaveBeenCalledTimes(1);
    });

    it("surfaces preserved manual queue under Up next in PlayerHub after dismiss", () => {
      usePlayerStore.getState().setQueue([video("a")], 0);
      usePlayerStore.getState().addToQueue(video("q1", "Saved For Later"));
      usePlayerStore.getState().dismissVideoPlayer();

      act(() => {
        root.render(createElement(MemoryRouter, null, createElement(PlayerHub)));
      });

      const hubUpNext = host.querySelector('[data-hub-up-next="true"]');
      expect(hubUpNext).not.toBeNull();
      expect(hubUpNext?.textContent).toContain("Up next");
      expect(hubUpNext?.textContent).toContain("Saved For Later");
    });
  });
});
