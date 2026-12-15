import { act, createElement, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { VideoSummary } from "../../types/video";
import {
  NEXT_VIDEO_PRELOAD_LEAD_SECONDS,
  VIDEO_CROSS_DISSOLVE_MAX_HOLD_MS,
  VIDEO_CROSS_DISSOLVE_MS,
  selectNextVideoToPreload,
  shouldStartVideoCrossDissolve,
  useVideoCrossDissolve,
  type VideoCrossDissolveState,
} from "./videoCrossDissolve";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeVideo(id: string): VideoSummary {
  return {
    id,
    title: `Video ${id}`,
    channelName: "Test Channel",
    thumbnailUrl: `https://example.com/${id}.jpg`,
    durationSeconds: 180,
  };
}

function fakeVideoElement(readyState = 4) {
  const video = document.createElement("video");
  for (const [key, value] of Object.entries({
    readyState,
    videoWidth: 1280,
    videoHeight: 720,
    clientWidth: 640,
    clientHeight: 360,
  })) {
    Object.defineProperty(video, key, { configurable: true, writable: true, value });
  }
  return video;
}

describe("videoCrossDissolve pure helpers", () => {
  it("uses a cross-dissolve duration within 0.5s - 0.75s", () => {
    expect(VIDEO_CROSS_DISSOLVE_MS).toBeGreaterThanOrEqual(500);
    expect(VIDEO_CROSS_DISSOLVE_MS).toBeLessThanOrEqual(750);
  });

  it("starts dissolve only on a real track change when Safe Motion is off", () => {
    expect(shouldStartVideoCrossDissolve("vid-a", "vid-b", false)).toBe(true);
    expect(shouldStartVideoCrossDissolve(undefined, "vid-a", false)).toBe(false);
    expect(shouldStartVideoCrossDissolve("vid-a", undefined, false)).toBe(false);
    expect(shouldStartVideoCrossDissolve("vid-a", "vid-a", false)).toBe(false);
    expect(shouldStartVideoCrossDissolve("vid-a", "vid-b", true)).toBe(false);
    expect(shouldStartVideoCrossDissolve("vid-a", "vid-b", false, true)).toBe(false);
  });

  it("preloads next queued video once playback has settled", () => {
    const a = makeVideo("vid-a");
    const b = makeVideo("vid-b");
    expect(
      selectNextVideoToPreload({
        currentVideoId: a.id,
        queue: [a, b],
        currentIndex: 0,
        repeatMode: "none",
        autoplayCandidates: [],
        autoplay: true,
        queueAutoplay: true,
        isLive: false,
        playbackSettled: false,
        currentTime: 5,
        duration: 180,
      }),
    ).toBeNull();

    expect(
      selectNextVideoToPreload({
        currentVideoId: a.id,
        queue: [a, b],
        currentIndex: 0,
        repeatMode: "none",
        autoplayCandidates: [],
        autoplay: true,
        queueAutoplay: true,
        isLive: false,
        playbackSettled: true,
        currentTime: 5,
        duration: 180,
      })?.id,
    ).toBe("vid-b");
  });

  it("preloads autoplay candidate within the end-of-track lead window", () => {
    const a = makeVideo("vid-a");
    const next = makeVideo("vid-auto");

    expect(
      selectNextVideoToPreload({
        currentVideoId: a.id,
        queue: [a],
        currentIndex: 0,
        repeatMode: "none",
        autoplayCandidates: [next],
        autoplay: true,
        queueAutoplay: true,
        isLive: false,
        playbackSettled: true,
        currentTime: 100,
        duration: 180,
      }),
    ).toBeNull();

    expect(
      selectNextVideoToPreload({
        currentVideoId: a.id,
        queue: [a],
        currentIndex: 0,
        repeatMode: "none",
        autoplayCandidates: [next],
        autoplay: true,
        queueAutoplay: true,
        isLive: false,
        playbackSettled: true,
        currentTime: 180 - NEXT_VIDEO_PRELOAD_LEAD_SECONDS,
        duration: 180,
      })?.id,
    ).toBe("vid-auto");
  });

  it("skips preloading for live streams and repeat-one loops", () => {
    const a = makeVideo("vid-a");
    const b = makeVideo("vid-b");
    expect(
      selectNextVideoToPreload({
        currentVideoId: a.id,
        queue: [a, b],
        currentIndex: 0,
        repeatMode: "one",
        autoplayCandidates: [],
        autoplay: true,
        queueAutoplay: true,
        isLive: false,
        playbackSettled: true,
        currentTime: 175,
        duration: 180,
      }),
    ).toBeNull();

    expect(
      selectNextVideoToPreload({
        currentVideoId: a.id,
        queue: [a, b],
        currentIndex: 0,
        repeatMode: "none",
        autoplayCandidates: [],
        autoplay: true,
        queueAutoplay: true,
        isLive: true,
        playbackSettled: true,
        currentTime: 175,
        duration: 180,
      }),
    ).toBeNull();
  });
});

describe("useVideoCrossDissolve", () => {
  let host: HTMLDivElement;
  let root: Root;
  let drawImage: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      return window.setTimeout(() => cb(performance.now()), 16);
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      window.clearTimeout(id);
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  interface HarnessProps {
    videoRef: RefObject<HTMLVideoElement | null>;
    videoId: string | undefined;
    poster?: string;
    mediaIdentity: string;
    hasError?: boolean;
    safeMotion?: boolean;
    disabled?: boolean;
    onState: (state: VideoCrossDissolveState) => void;
  }

  function Harness(props: HarnessProps) {
    const state = useVideoCrossDissolve({
      videoRef: props.videoRef,
      videoId: props.videoId,
      poster: props.poster,
      mediaIdentity: props.mediaIdentity,
      hasError: props.hasError ?? false,
      safeMotion: props.safeMotion ?? false,
      disabled: props.disabled ?? false,
    });
    props.onState(state);

    return createElement(
      "div",
      { "data-player-stage": "true" },
      state.active
        ? state.kind === "canvas"
          ? createElement("canvas", {
              ref: state.canvasRef,
              "data-video-cross-dissolve": "true",
              "data-dissolve-phase": state.phase,
              style: state.style,
            })
          : state.posterUrl
            ? createElement("img", {
                src: state.posterUrl,
                "data-video-cross-dissolve": "true",
                "data-dissolve-phase": state.phase,
                style: state.style,
              })
            : null
        : null,
    );
  }

  const dissolveLayers = () => host.querySelectorAll("[data-video-cross-dissolve='true']");

  it("keeps a single layer at rest, mounts a second layer only during dissolve, and unmounts after 600ms", () => {
    const video = fakeVideoElement(4);
    const videoRef: RefObject<HTMLVideoElement | null> = { current: video };
    let latest!: VideoCrossDissolveState;

    // Initial mount: no dissolve layer.
    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-a",
          poster: "https://example.com/a.jpg",
          mediaIdentity: "https://stream.test/a.mp4",
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });
    expect(latest.active).toBe(false);
    expect(dissolveLayers().length).toBe(0);

    // Track change (autoplay or click): captures outgoing frame and mounts the 2nd layer.
    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-b",
          poster: "https://example.com/b.jpg",
          mediaIdentity: "https://stream.test/a.mp4",
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });
    expect(latest.active).toBe(true);
    expect(latest.phase).toBe("holding");
    expect(latest.kind).toBe("canvas");
    expect(dissolveLayers().length).toBe(1);
    expect((dissolveLayers()[0] as HTMLElement).style.opacity).toBe("1");

    // Incoming video swaps source and is loading (readyState < 2).
    Object.defineProperty(video, "readyState", { configurable: true, writable: true, value: 0 });
    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-b",
          poster: "https://example.com/b.jpg",
          mediaIdentity: "https://stream.test/b.mp4",
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });
    expect(latest.phase).toBe("holding");

    // Incoming video decodes its first frame -> starts 600ms cross-dissolve.
    act(() => {
      video.dispatchEvent(new Event("loadeddata"));
      vi.advanceTimersByTime(16);
    });
    expect(latest.active).toBe(true);
    expect(latest.phase).toBe("dissolving");
    expect(dissolveLayers().length).toBe(1);
    expect((dissolveLayers()[0] as HTMLElement).style.opacity).toBe("0");
    expect((dissolveLayers()[0] as HTMLElement).style.transition).toBe(`opacity ${VIDEO_CROSS_DISSOLVE_MS}ms ease-in-out`);

    // Mid-dissolve: still 2 layers (video + dissolve overlay).
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(latest.active).toBe(true);
    expect(dissolveLayers().length).toBe(1);

    // Dissolve finishes: second layer is completely unmounted.
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(latest.active).toBe(false);
    expect(latest.phase).toBe("idle");
    expect(dissolveLayers().length).toBe(0);
  });

  it("does not dissolve on scrub/seek or quality switch within the same video", () => {
    const video = fakeVideoElement(4);
    const videoRef: RefObject<HTMLVideoElement | null> = { current: video };
    let latest!: VideoCrossDissolveState;

    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-a",
          poster: "https://example.com/a.jpg",
          mediaIdentity: "https://stream.test/a-720p.mp4",
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });

    // Simulate scrub/seek event and quality switch on same track.
    act(() => {
      video.dispatchEvent(new Event("seeking"));
      video.dispatchEvent(new Event("seeked"));
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-a",
          poster: "https://example.com/a.jpg",
          mediaIdentity: "https://stream.test/a-1080p.mp4",
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });

    expect(latest.active).toBe(false);
    expect(latest.phase).toBe("idle");
    expect(dissolveLayers().length).toBe(0);
  });

  it("performs a hard cut with zero extra layer when Safe Motion is enabled", () => {
    const video = fakeVideoElement(4);
    const videoRef: RefObject<HTMLVideoElement | null> = { current: video };
    let latest!: VideoCrossDissolveState;

    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-a",
          poster: "https://example.com/a.jpg",
          mediaIdentity: "https://stream.test/a.mp4",
          safeMotion: true,
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });

    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-b",
          poster: "https://example.com/b.jpg",
          mediaIdentity: "https://stream.test/b.mp4",
          safeMotion: true,
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });

    expect(latest.active).toBe(false);
    expect(latest.phase).toBe("idle");
    expect(dissolveLayers().length).toBe(0);
  });

  it("immediately cancels an active dissolve if Safe Motion is turned on mid-transition", () => {
    const video = fakeVideoElement(4);
    const videoRef: RefObject<HTMLVideoElement | null> = { current: video };
    let latest!: VideoCrossDissolveState;

    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-a",
          mediaIdentity: "https://stream.test/a.mp4",
          safeMotion: false,
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });

    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-b",
          mediaIdentity: "https://stream.test/a.mp4",
          safeMotion: false,
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });
    expect(latest.active).toBe(true);
    expect(dissolveLayers().length).toBe(1);

    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-b",
          mediaIdentity: "https://stream.test/b.mp4",
          safeMotion: true,
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });
    expect(latest.active).toBe(false);
    expect(dissolveLayers().length).toBe(0);
  });

  it("falls back to the outgoing poster when the video has no decoded frame yet and clears on error", () => {
    const video = fakeVideoElement(0);
    const videoRef: RefObject<HTMLVideoElement | null> = { current: video };
    let latest!: VideoCrossDissolveState;

    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-a",
          poster: "https://example.com/a.jpg",
          mediaIdentity: "https://stream.test/a.mp4",
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });

    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-b",
          poster: "https://example.com/b.jpg",
          mediaIdentity: "https://stream.test/a.mp4",
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });
    expect(latest.active).toBe(true);
    expect(latest.kind).toBe("poster");
    expect(dissolveLayers().length).toBe(1);
    expect((dissolveLayers()[0] as HTMLImageElement).src).toBe("https://example.com/a.jpg");

    // Stream error cancels dissolve immediately.
    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-b",
          poster: "https://example.com/b.jpg",
          mediaIdentity: "",
          hasError: true,
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });
    expect(latest.active).toBe(false);
    expect(dissolveLayers().length).toBe(0);
  });

  it("releases the dissolve after max hold timeout and never stacks more than one dissolve layer on rapid skips", () => {
    const video = fakeVideoElement(4);
    const videoRef: RefObject<HTMLVideoElement | null> = { current: video };
    let latest!: VideoCrossDissolveState;

    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-a",
          mediaIdentity: "https://stream.test/a.mp4",
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });

    // Rapid skips A -> B -> C.
    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-b",
          mediaIdentity: "https://stream.test/a.mp4",
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });
    expect(dissolveLayers().length).toBe(1);

    act(() => {
      root.render(
        createElement(Harness, {
          videoRef,
          videoId: "vid-c",
          mediaIdentity: "https://stream.test/a.mp4",
          onState: (s) => {
            latest = s;
          },
        }),
      );
    });
    expect(dissolveLayers().length).toBe(1);

    // Even if incoming video stalls, max hold timeout starts dissolve and unmounts cleanly.
    act(() => {
      vi.advanceTimersByTime(VIDEO_CROSS_DISSOLVE_MAX_HOLD_MS + 16);
    });
    expect(latest.phase).toBe("dissolving");

    act(() => {
      vi.advanceTimersByTime(VIDEO_CROSS_DISSOLVE_MS);
    });
    expect(latest.active).toBe(false);
    expect(dissolveLayers().length).toBe(0);
  });
});
