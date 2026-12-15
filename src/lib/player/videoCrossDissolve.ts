import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";

import { nextAutoAdvanceVideo, nextOnSkip } from "../autoAdvance";
import { heldFrameSize } from "./useFrameHold";
import type { RepeatMode } from "../../store/usePlayerStore";
import type { VideoSummary } from "../../types/video";

/**
 * Video-only cross-dissolve duration on track change (within 0.5s - 0.75s).
 */
export const VIDEO_CROSS_DISSOLVE_MS = 600;

/**
 * Maximum time to hold the outgoing frame while waiting for the incoming
 * video's first decoded frame before fading out anyway.
 */
export const VIDEO_CROSS_DISSOLVE_MAX_HOLD_MS = 2500;

/**
 * Lead window before the end of playback where an upcoming autoplay video
 * is preloaded so the dissolve lands on a warmed stream.
 */
export const NEXT_VIDEO_PRELOAD_LEAD_SECONDS = 20;

export type VideoCrossDissolvePhase = "idle" | "holding" | "dissolving";

export type VideoCrossDissolveLayer =
  | {
      kind: "canvas";
      sourceCanvas: HTMLCanvasElement;
      transform: string;
    }
  | {
      kind: "poster";
      posterUrl: string;
      transform: string;
    };

export interface VideoCrossDissolveState {
  active: boolean;
  phase: VideoCrossDissolvePhase;
  kind: VideoCrossDissolveLayer["kind"] | null;
  posterUrl: string | null;
  durationMs: number;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  style: CSSProperties;
  cancel: () => void;
}

export interface UseVideoCrossDissolveOptions {
  videoRef: RefObject<HTMLVideoElement | null>;
  videoId: string | undefined;
  poster?: string;
  mediaIdentity: string;
  hasError: boolean;
  safeMotion: boolean;
  disabled?: boolean;
  durationMs?: number;
}

export interface NextVideoPreloadInput {
  currentVideoId: string | null | undefined;
  queue: VideoSummary[];
  currentIndex: number;
  repeatMode: RepeatMode;
  autoplayCandidates: VideoSummary[];
  autoplay: boolean;
  queueAutoplay: boolean;
  isLive: boolean;
  playbackSettled: boolean;
  currentTime?: number;
  duration?: number;
}

/**
 * True only on a real track change (autoplay or click to a different videoId),
 * never on initial mount, scrubbing/seeking within the same video, or when
 * Safe Motion / reduced motion is active.
 */
export function shouldStartVideoCrossDissolve(
  prevVideoId: string | undefined,
  nextVideoId: string | undefined,
  safeMotion: boolean,
  disabled = false,
): boolean {
  if (safeMotion || disabled) return false;
  if (!prevVideoId || !nextVideoId) return false;
  return prevVideoId !== nextVideoId;
}

/**
 * Picks the next video to preload without mounting a second video layer.
 * - Once playback has settled, warms the next queued video (for click-next or autoplay).
 * - Within the end-of-track lead window, warms whatever autoplay will advance to next.
 */
export function selectNextVideoToPreload(input: NextVideoPreloadInput): VideoSummary | null {
  if (!input.currentVideoId || input.isLive || input.repeatMode === "one") return null;

  const queueState = {
    queue: input.queue,
    currentIndex: input.currentIndex,
    repeatMode: input.repeatMode,
    autoplayCandidates: input.autoplayCandidates,
  };

  const nearEnd =
    typeof input.currentTime === "number" &&
    typeof input.duration === "number" &&
    input.duration > 0 &&
    input.duration - input.currentTime <= NEXT_VIDEO_PRELOAD_LEAD_SECONDS;

  if (nearEnd) {
    const autoNext = nextAutoAdvanceVideo(queueState, {
      autoplay: input.autoplay,
      queueAutoplay: input.queueAutoplay,
    });
    if (autoNext && autoNext.id !== input.currentVideoId) return autoNext;
  }

  if (input.playbackSettled) {
    const queuedNext =
      input.queue[input.currentIndex + 1] ??
      (input.repeatMode === "all" && input.queue.length > 1 ? input.queue[0] : undefined) ??
      null;
    if (queuedNext && queuedNext.id !== input.currentVideoId) return queuedNext;

    if (nearEnd) {
      const skipNext = nextOnSkip(queueState);
      if (skipNext && skipNext.id !== input.currentVideoId) return skipNext;
    }
  }

  return null;
}

/**
 * Captures the outgoing video's current frame into an offscreen canvas so the
 * DOM keeps only a single video layer outside of an active dissolve.
 */
export function captureOutgoingVideoLayer(
  video: HTMLVideoElement | null,
  fallbackPoster?: string,
): VideoCrossDissolveLayer | null {
  const transform = video?.style?.transform ?? "";

  if (video && video.readyState >= 2) {
    const size = heldFrameSize(
      video.videoWidth,
      video.videoHeight,
      video.clientWidth || video.videoWidth,
      video.clientHeight || video.videoHeight,
      typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
    );
    if (size && typeof document !== "undefined") {
      try {
        const offscreen = document.createElement("canvas");
        offscreen.width = size.width;
        offscreen.height = size.height;
        const ctx = offscreen.getContext("2d");
        if (ctx) {
          ctx.drawImage(video, 0, 0, size.width, size.height);
          return { kind: "canvas", sourceCanvas: offscreen, transform };
        }
      } catch {
        // Tainted or unreadable video frame: fall through to poster fallback.
      }
    }
  }

  if (fallbackPoster) {
    return { kind: "poster", posterUrl: fallbackPoster, transform };
  }

  return null;
}

function releaseLayerPixels(layer: VideoCrossDissolveLayer | null) {
  if (layer?.kind === "canvas") {
    layer.sourceCanvas.width = 0;
    layer.sourceCanvas.height = 0;
  }
}

interface ActiveDissolve {
  phase: Exclude<VideoCrossDissolvePhase, "idle">;
  layer: VideoCrossDissolveLayer;
  targetVideoId: string;
  startingMediaIdentity: string;
  token: number;
}

/**
 * Drives a 0.5-0.75s video-only cross-dissolve on track change (autoplay + click),
 * never on scrub/seek. Under Safe Motion / reduced motion, cuts hard with zero
 * transition and zero extra layer. Only mounts the second layer during the dissolve.
 */
export function useVideoCrossDissolve({
  videoRef,
  videoId,
  poster,
  mediaIdentity,
  hasError,
  safeMotion,
  disabled = false,
  durationMs = VIDEO_CROSS_DISSOLVE_MS,
}: UseVideoCrossDissolveOptions): VideoCrossDissolveState {
  const clampedDurationMs = Math.max(500, Math.min(750, durationMs));
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastVideoIdRef = useRef<string | undefined>(videoId);
  const lastPosterRef = useRef<string | undefined>(poster);
  const tokenRef = useRef(0);
  const holdTimerRef = useRef<number | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  const [activeDissolve, setActiveDissolve] = useState<ActiveDissolve | null>(null);
  const activeDissolveRef = useRef<ActiveDissolve | null>(null);
  activeDissolveRef.current = activeDissolve;

  const clearTimers = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const cancel = useCallback(() => {
    clearTimers();
    tokenRef.current += 1;
    const current = activeDissolveRef.current;
    if (current) {
      releaseLayerPixels(current.layer);
      activeDissolveRef.current = null;
      setActiveDissolve(null);
    }
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }, [clearTimers]);

  const startFadeOut = useCallback(
    (token: number) => {
      if (tokenRef.current !== token) return;
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      const scheduleFade = () => {
        rafRef.current = null;
        if (tokenRef.current !== token) return;
        setActiveDissolve((prev) => {
          if (!prev || prev.token !== token) return prev;
          if (prev.phase === "dissolving") return prev;
          return { ...prev, phase: "dissolving" };
        });
        if (fadeTimerRef.current !== null) {
          window.clearTimeout(fadeTimerRef.current);
        }
        fadeTimerRef.current = window.setTimeout(() => {
          fadeTimerRef.current = null;
          if (tokenRef.current !== token) return;
          cancel();
        }, clampedDurationMs);
      };

      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        rafRef.current = window.requestAnimationFrame(scheduleFade);
      } else {
        scheduleFade();
      }
    },
    [cancel, clampedDurationMs],
  );

  // Track changes are captured synchronously in useLayoutEffect BEFORE useVideoStream's
  // useEffect swaps out the video element's media source.
  useLayoutEffect(() => {
    const prevVideoId = lastVideoIdRef.current;
    const prevPoster = lastPosterRef.current;
    lastVideoIdRef.current = videoId;
    lastPosterRef.current = poster;

    if (safeMotion || disabled) {
      if (activeDissolveRef.current) cancel();
      return;
    }

    if (!shouldStartVideoCrossDissolve(prevVideoId, videoId, safeMotion, disabled)) {
      return;
    }

    clearTimers();
    if (activeDissolveRef.current) {
      releaseLayerPixels(activeDissolveRef.current.layer);
    }

    const layer = captureOutgoingVideoLayer(videoRef.current, prevPoster);
    if (!layer || !videoId) {
      activeDissolveRef.current = null;
      setActiveDissolve(null);
      return;
    }

    const token = tokenRef.current + 1;
    tokenRef.current = token;
    const nextState: ActiveDissolve = {
      phase: "holding",
      layer,
      targetVideoId: videoId,
      startingMediaIdentity: mediaIdentity,
      token,
    };
    activeDissolveRef.current = nextState;
    setActiveDissolve(nextState);

    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      startFadeOut(token);
    }, VIDEO_CROSS_DISSOLVE_MAX_HOLD_MS);
  }, [cancel, clearTimers, disabled, mediaIdentity, poster, safeMotion, startFadeOut, videoId, videoRef]);

  // Paint the captured offscreen canvas into the mounted overlay canvas once it mounts.
  useLayoutEffect(() => {
    if (!activeDissolve || activeDissolve.layer.kind !== "canvas") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const source = activeDissolve.layer.sourceCanvas;
    if (source.width <= 0 || source.height <= 0) return;
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(source, 0, 0, source.width, source.height);
    }
  }, [activeDissolve?.token]);

  // Cancel immediately on stream error so the error overlay is never obscured.
  useEffect(() => {
    if (hasError && activeDissolveRef.current) {
      cancel();
    }
  }, [cancel, hasError]);

  // Begin dissolving as soon as the incoming video's new source produces its first frame.
  useEffect(() => {
    if (!activeDissolve || activeDissolve.phase !== "holding") return;
    const video = videoRef.current;
    if (!video) return;

    const sourceSwapped = mediaIdentity !== "" && mediaIdentity !== activeDissolve.startingMediaIdentity;
    if (!sourceSwapped) return;

    const token = activeDissolve.token;
    const onReady = () => startFadeOut(token);

    if (video.readyState >= 2) {
      onReady();
      return;
    }

    video.addEventListener("loadeddata", onReady, { once: true });
    video.addEventListener("canplay", onReady, { once: true });
    video.addEventListener("playing", onReady, { once: true });
    return () => {
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("canplay", onReady);
      video.removeEventListener("playing", onReady);
    };
  }, [activeDissolve, mediaIdentity, startFadeOut, videoRef]);

  // Clean up timers and canvas memory on unmount.
  useEffect(() => cancel, [cancel]);

  const phase: VideoCrossDissolvePhase = activeDissolve?.phase ?? "idle";
  const active = activeDissolve !== null;
  const kind = activeDissolve?.layer.kind ?? null;
  const posterUrl = activeDissolve?.layer.kind === "poster" ? activeDissolve.layer.posterUrl : null;
  const transform = activeDissolve?.layer.transform ?? "";

  const style = useMemo<CSSProperties>(() => {
    if (!active) return {};
    return {
      opacity: phase === "dissolving" ? 0 : 1,
      transition: phase === "dissolving" ? `opacity ${clampedDurationMs}ms ease-in-out` : "none",
      transform: transform || undefined,
      willChange: "opacity",
    };
  }, [active, clampedDurationMs, phase, transform]);

  return {
    active,
    phase,
    kind,
    posterUrl,
    durationMs: clampedDurationMs,
    canvasRef,
    style,
    cancel,
  };
}
