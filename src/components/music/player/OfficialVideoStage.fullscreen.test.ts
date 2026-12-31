import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SongItem } from "../../../types/music";
import { useMusicPlayerStore } from "../../../store/useMusicPlayerStore";
import { OfficialVideoStage } from "./OfficialVideoStage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Founder defect, 2026-12-31 (Sonja, Toshiba, castfix3 build): clicking
 * the expand icon at the top-right of the official-video inset PAUSED
 * the video and fullscreen never engaged.
 *
 * Root cause: the Defect I cross-dissolve gave the two video slots
 * inline z-indexes (front 2, back 1) but the stage's control cluster
 * (pop-out + fullscreen buttons) kept z-index auto. A positioned
 * element with a positive z-index paints AND hit-tests above a
 * positioned z-auto sibling regardless of DOM order, so every click
 * aimed at the buttons actually landed on the front <video> — whose
 * onClick is togglePlay. The buttons were visible only through the
 * video element's transparent (letterboxed) regions. The loading veil
 * has the same problem: it now paints under the front frame.
 *
 * jsdom has no layout/hit-testing, so the defect is pinned by its
 * stacking invariant (controls and veil must stack above the front
 * slot) plus the behavioral contract of the expand/exit path itself.
 */

const mockResolveStreamInfo = vi.fn();
vi.mock("../../../lib/streamResolution", () => ({
  resolveStreamInfo: (...args: unknown[]) => mockResolveStreamInfo(...args),
}));

const streamInfoFor = (videoId: string) => ({
  streamId: `s-${videoId}`,
  localUrl: `http://127.0.0.1:9999/${videoId}.mp4`,
  expiresAt: "",
  variants: [
    {
      id: "v1",
      localUrl: `http://127.0.0.1:9999/${videoId}.mp4`,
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

const trackOne: SongItem = {
  id: "track-1",
  videoId: "track-1",
  title: "Space Lord",
  artists: [{ name: "Monster Magnet", id: "UC-mm" }],
  album: { id: "alb-1", name: "Powertrip" },
  duration: 263,
  musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
  thumbnail: "https://example.com/cover.jpg",
  explicit: false,
  playlistId: null,
  params: null,
};

const trackTwo: SongItem = { ...trackOne, id: "track-2", videoId: "track-2", title: "Negasonic Teenage Warhead" };

/** Effective stacking level among the stage's positioned siblings. */
const effectiveZ = (el: HTMLElement): number => {
  const inline = el.style.zIndex;
  if (inline !== "" && !Number.isNaN(Number(inline))) return Number(inline);
  for (const cls of Array.from(el.classList)) {
    const match = /^z-(\d+)$/.exec(cls);
    if (match) return Number(match[1]);
  }
  return 0; // z-index auto: below every positive z-index sibling
};

const flushMicrotasks = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

describe("OfficialVideoStage fullscreen expand (founder defect 2026-12-31)", () => {
  let host: HTMLDivElement;
  let root: Root;

  const renderStage = async (videoId: string, title: string) => {
    await act(async () => {
      root.render(createElement(OfficialVideoStage, { videoId, poster: trackOne.thumbnail, title }));
    });
    await flushMicrotasks();
  };

  const stageRoot = () => host.querySelector<HTMLElement>("[data-official-video-stage='true']");
  const videos = () => Array.from(host.querySelectorAll<HTMLVideoElement>("video"));
  const frontVideo = () => videos().find((v) => v.getAttribute("aria-label") !== null) ?? videos()[0];
  const frontVideoEl = (): HTMLVideoElement => {
    const el = frontVideo();
    if (!el) throw new Error("front video element not rendered");
    return el;
  };
  const videoAt = (idx: number): HTMLVideoElement => {
    const el = videos()[idx];
    if (!el) throw new Error(`video slot ${idx} not rendered`);
    return el;
  };
  const fullscreenButton = () =>
    host.querySelector<HTMLButtonElement>("button[aria-label='Fullscreen'], button[aria-label='Exit fullscreen']");

  beforeEach(() => {
    mockResolveStreamInfo.mockReset();
    mockResolveStreamInfo.mockImplementation((...args: unknown[]) =>
      Promise.resolve(streamInfoFor(String(args[0]))),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    useMusicPlayerStore.setState({
      currentTrack: trackOne,
      queue: [trackOne, trackTwo],
      currentIndex: 0,
      progress: 151,
      duration: 263,
      isPlaying: true,
      isBuffering: false,
      isMuted: false,
      volume: 0.8,
      videoMode: true,
      officialVideoId: "track-1",
      videoStageFullscreen: false,
      musicFullscreen: false,
      viewState: "full",
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("stacks the stage controls and the loading veil above the front video slot", async () => {
    await renderStage("track-1", trackOne.title);

    const front = frontVideoEl();
    // Premise of the defect: the front slot carries a positive z-index.
    expect(effectiveZ(front)).toBeGreaterThan(0);

    const button = fullscreenButton();
    expect(button).not.toBeNull();
    const controls = button?.parentElement as HTMLElement;
    // Both stage buttons live in this cluster; if it does not stack
    // above the front video, clicks land on the video (togglePlay).
    expect(controls.querySelector("button[aria-label='Pop out player'], button[aria-label='Restore player']")).not.toBeNull();
    expect(effectiveZ(controls)).toBeGreaterThan(effectiveZ(front));

    // The loading veil must also paint over the frame, not under it.
    const spinner = host.querySelector(".animate-spin");
    expect(spinner).not.toBeNull();
    expect(effectiveZ(spinner?.parentElement as HTMLElement)).toBeGreaterThan(effectiveZ(front));
  });

  it("expand enters stage fullscreen without pausing; exit returns to the inset still playing", async () => {
    await renderStage("track-1", trackOne.title);

    act(() => {
      fullscreenButton()?.click();
    });
    await flushMicrotasks();

    expect(useMusicPlayerStore.getState().videoStageFullscreen).toBe(true);
    expect(stageRoot()?.dataset.stageFullscreen).toBe("true");
    expect(useMusicPlayerStore.getState().isPlaying).toBe(true);
    expect(useMusicPlayerStore.getState().progress).toBe(151);

    const exitButton = host.querySelector<HTMLButtonElement>("button[aria-label='Exit fullscreen']");
    expect(exitButton).not.toBeNull();
    act(() => {
      exitButton?.click();
    });
    await flushMicrotasks();

    expect(useMusicPlayerStore.getState().videoStageFullscreen).toBe(false);
    expect(stageRoot()?.dataset.stageFullscreen).toBeUndefined();
    expect(useMusicPlayerStore.getState().isPlaying).toBe(true);
  });

  it("Escape exits stage fullscreen without pausing", async () => {
    await renderStage("track-1", trackOne.title);
    act(() => {
      fullscreenButton()?.click();
    });
    await flushMicrotasks();
    expect(useMusicPlayerStore.getState().videoStageFullscreen).toBe(true);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await flushMicrotasks();

    expect(useMusicPlayerStore.getState().videoStageFullscreen).toBe(false);
    expect(useMusicPlayerStore.getState().isPlaying).toBe(true);
  });

  it("stage fullscreen survives a track change (Defect H): a remounted stage comes back fullscreen", async () => {
    await renderStage("track-1", trackOne.title);
    act(() => {
      fullscreenButton()?.click();
    });
    await flushMicrotasks();
    expect(useMusicPlayerStore.getState().videoStageFullscreen).toBe(true);

    // The stage unmounts and remounts on track change; the store flag
    // is what carries the presentation across.
    act(() => root.unmount());
    root = createRoot(host);
    useMusicPlayerStore.setState({ currentTrack: trackTwo, currentIndex: 1, officialVideoId: "track-2" });
    await renderStage("track-2", trackTwo.title);

    expect(stageRoot()?.dataset.stageFullscreen).toBe("true");
    expect(useMusicPlayerStore.getState().videoStageFullscreen).toBe(true);
    expect(useMusicPlayerStore.getState().isPlaying).toBe(true);
  });

  it("expand mid-dissolve keeps the front slot and playback; the dissolve still falls back to a clean cut (Defect I)", async () => {
    vi.useFakeTimers();
    await renderStage("track-1", trackOne.title);
    expect(frontVideoEl().src).toContain("track-1.mp4");

    // Track change: the incoming source preloads into the back slot;
    // the front slot keeps the stage until the incoming can play.
    await renderStage("track-2", trackTwo.title);
    expect(videoAt(1).src).toContain("track-2.mp4");
    expect(frontVideoEl().src).toContain("track-1.mp4");

    act(() => {
      fullscreenButton()?.click();
    });
    await flushMicrotasks();
    expect(useMusicPlayerStore.getState().videoStageFullscreen).toBe(true);
    expect(useMusicPlayerStore.getState().isPlaying).toBe(true);
    expect(frontVideoEl().src).toContain("track-1.mp4");

    // The standby never becomes ready in this environment, so the
    // ready-timeout must land the clean cut on the front slot.
    await act(async () => {
      vi.advanceTimersByTime(2_600);
    });
    await flushMicrotasks();
    expect(frontVideoEl().src).toContain("track-2.mp4");
    expect(useMusicPlayerStore.getState().isPlaying).toBe(true);
    expect(useMusicPlayerStore.getState().videoStageFullscreen).toBe(true);
  });
});
