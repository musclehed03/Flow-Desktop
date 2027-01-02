import { SensoryAdvisory } from "../accessibility/SensoryAdvisory";
import { miniPlayerWidthPx } from "../../lib/miniPlayerSize";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { GripHorizontal, Maximize2, RotateCcw, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { getString } from "../../lib/i18n/index";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";
import { usePlayerStore } from "../../store/usePlayerStore";
import { shouldUnmountVideoElement } from "../../lib/player/audioOnlyMode";
import { PLAYER_CLEARED_EVENT } from "../../lib/player/clearPlayer";
import { useSurfaceLayout } from "../../lib/useSurfaceLayout";
import { SURFACE_DOCK_KEEP_OUT } from "../../lib/surfaceLayout";
import { floatingBottomSpace, useReserveBottomPixels } from "../../lib/bottomChrome";
import { dispatchMixedMediaEnded } from "../../lib/mixedMediaEvents";
import { SETTINGS } from "../../lib/settings/schema";
import { FlowPlayerCore } from "./FlowPlayerCore";
import { decideRouteChangePlayerAction, watchVideoIdFromPath } from "../../lib/watchRouteSync";
import { expandPlayerInOwnerTab } from "../../lib/tabs/tabPlayback";
import { useTabsStore } from "../../store/useTabsStore";
import { useMediaSessionMetadata } from "../../lib/useMediaSessionMetadata";
import { glideFrame } from "../../lib/theaterGlide";
import { MOTION_EASE, motionMs } from "../../lib/motion";
import { AmbientGlowHostContext } from "../player/ambientGlowHost";
import { FullscreenPanelHost } from "./FullscreenPanelHost";

/** Floating-player frame limits, carried over from the Deviants side. */
const VIDEO_PIP_CONSTRAINTS = { minWidth: 280, minHeight: 158, maxWidth: 720, maxHeight: 405, margin: 12 } as const;

type PlayerBounds = {
  top: number;
  left: number;
  width: number;
  height: number;
};

function readSlotBounds(): PlayerBounds | null {
  const slot = document.querySelector<HTMLElement>("[data-flow-watch-player-slot='true']");
  if (!slot) return null;
  const rect = slot.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
  };
}

function boundsEqual(a: PlayerBounds | null, b: PlayerBounds | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

export function GlobalVideoPlayer() {
  const navigate = useNavigate();
  const location = useLocation();
  const currentVideo = usePlayerStore((s) => s.currentVideo);
  const videoPlayerMode = usePlayerStore((s) => s.videoPlayerMode);
  const isVideoFullscreen = usePlayerStore((s) => s.isVideoFullscreen);
  const isVideoFullscreenTransitioning = usePlayerStore((s) => s.isVideoFullscreenTransitioning);
  const isTheaterMode = usePlayerStore((s) => s.isTheaterMode);
  const setFullscreenPanel = usePlayerStore((s) => s.setFullscreenPanel);
  const watchPageCache = usePlayerStore((s) => s.watchPageCache);
  const enterVideoPip = usePlayerStore((s) => s.enterVideoPip);
  const expandVideoPlayer = usePlayerStore((s) => s.expandVideoPlayer);
  const dismissVideoPlayer = usePlayerStore((s) => s.dismissVideoPlayer);
  const keepWatching = useAppSettingsStore((s) => s.values[SETTINGS.KEEP_WATCHING_VIEW_ENABLED] !== "false");
  const autoPipEnabled = useAppSettingsStore((s) => s.values[SETTINGS.AUTO_PIP_ENABLED] !== "false");
  const audioOnlyMode = useAppSettingsStore((s) => s.values[SETTINGS.AUDIO_ONLY_MODE] === "true");
  const hasActiveMusic = useMusicPlayerStore((s) => s.currentTrack !== null);
  const unmountedForAudioOnly = shouldUnmountVideoElement(audioOnlyMode, hasActiveMusic);

  const [slotBounds, setSlotBounds] = useState<PlayerBounds | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  // In the Watch page the glow sits in its own layer under the text columns and the picture above
  // them. The page scrolls on the compositor before the frame catches up, and text sliding up
  // under the picture is hidden where text over it was not (#1048).
  const glowHostRef = useRef<HTMLDivElement | null>(null);
  const [glowHost, setGlowHost] = useState<HTMLDivElement | null>(null);
  const bindGlowHost = useCallback((el: HTMLDivElement | null) => {
    glowHostRef.current = el;
    setGlowHost(el);
  }, []);
  const lastSlotBoundsRef = useRef<PlayerBounds | null>(null);
  const previousPathRef = useRef(location.pathname);
  const previousVideoIdRef = useRef(currentVideo?.id ?? null);
  const miniPlayerSize = useAppSettingsStore((state) => state.values[SETTINGS.MINI_PLAYER_SIZE]);
  const pipSurface = useSurfaceLayout("video-pip", () => {
    // The mini-player size setting is the first-run size; a dragged/resized
    // surface keeps its saved layout after that.
    const width = miniPlayerWidthPx(miniPlayerSize);
    const height = Math.round((width * 9) / 16);
    return {
      x: Math.max(12, window.innerWidth - width - 24),
      y: Math.max(12, window.innerHeight - SURFACE_DOCK_KEEP_OUT - height),
      width,
      height,
    };
  }, VIDEO_PIP_CONSTRAINTS);

  const isFloating = videoPlayerMode === "pip";
  // The grip and buttons fade with the player's own controls, on the same idle rule. The buttons
  // sit outside the player, so resting on them counts as leaving it; they hold themselves up then.
  const playerChromeShown = usePlayerStore((s) => s.isPlayerChromeShown);
  const [overButtons, setOverButtons] = useState(false);
  const chromeShown = playerChromeShown || overButtons;
  // Expand and Close remove the buttons under the pointer, so no pointerleave ever arrives.
  useEffect(() => {
    if (!isFloating) setOverButtons(false);
  }, [isFloating]);
  // Fullscreen keeps the "pip" mode, and its frame fills the window with insets.
  // The pop-out window owns playback in this mode, so this window renders no
  // media element — two decoding the same video would double audio and CPU.
  const isPoppedOut = videoPlayerMode === "window";
  const floatingReserve =
    isFloating && !isVideoFullscreen && !isPoppedOut && Boolean(currentVideo) && typeof window !== "undefined"
      ? floatingBottomSpace(pipSurface.layout, window.innerHeight, pipSurface.layout.height + SURFACE_DOCK_KEEP_OUT)
      : 0;
  useReserveBottomPixels(floatingReserve, floatingReserve > 0);
  const cachedDetails =
    currentVideo && watchPageCache?.videoId === currentVideo.id
      ? watchPageCache.videoDetails
      : null;

  useEffect(() => {
    const previousVideoId = previousVideoIdRef.current;
    const nextVideoId = currentVideo?.id ?? null;
    previousVideoIdRef.current = nextVideoId;

    if (!nextVideoId || previousVideoId === nextVideoId) return;
    const routeVideoId = watchVideoIdFromPath(location.pathname);
    if ((routeVideoId && routeVideoId !== nextVideoId)
      || (keepWatching && videoPlayerMode === "watch" && !routeVideoId)) {
      navigate(`/watch/${nextVideoId}`, { replace: true });
    }
  }, [currentVideo?.id, location.pathname, navigate, keepWatching, videoPlayerMode]);

  // While the pop-out owns playback it also owns the OS transport controls.
  useMediaSessionMetadata(!isPoppedOut);

  useEffect(() => {
    if (isFloating || isPoppedOut || isVideoFullscreen || !currentVideo) return;

    // Position is owned here alone and moves with a transform, which the
    // compositor applies without a layout pass on every scroll frame. React's
    // frameStyle sets only the size, so a re-render can't snap the frame back
    // to a stale position.
    const writeFrameBounds = (bounds: PlayerBounds, prev: PlayerBounds | null) => {
      for (const layer of [frameRef.current, glowHostRef.current]) {
        if (!layer) continue;
        layer.style.transform = `translate3d(${bounds.left}px, ${bounds.top}px, 0)`;
        if (!prev || prev.width !== bounds.width || prev.height !== bounds.height) {
          layer.style.width = `${bounds.width}px`;
          layer.style.height = `${bounds.height}px`;
        }
      }
    };

    // The page scrolls inside PageWrapper's <main>, which starts where the top bar ends.
    let pageTop: number | null = null;
    const publishBelowTopbar = (below: boolean) => {
      const player = usePlayerStore.getState();
      if (player.isPlayerBelowTopbar !== below) player.setIsPlayerBelowTopbar(below);
    };

    const sync = () => {
      const next = readSlotBounds();
      if (!next) return;
      pageTop ??=
        document.querySelector("[data-flow-watch-player-slot='true']")?.closest("main")?.getBoundingClientRect().top ?? null;
      publishBelowTopbar(pageTop !== null && next.top >= pageTop - 0.5);
      const prev = lastSlotBoundsRef.current;
      lastSlotBoundsRef.current = next;
      if (!boundsEqual(prev, next)) writeFrameBounds(next, prev);
      if (!prev || prev.width !== next.width || prev.height !== next.height) {
        setSlotBounds((old) => (boundsEqual(old, next) ? old : next));
      }
    };

    sync();
    const slot = document.querySelector<HTMLElement>("[data-flow-watch-player-slot='true']");
    let resizeRaf: number | null = null;
    const onResize = () => {
      pageTop = null;
      if (resizeRaf !== null) return;
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = null;
        sync();
      });
    };
    const observer = new ResizeObserver(onResize);
    if (slot) observer.observe(slot);
    window.addEventListener("resize", onResize);

    let scrollRaf: number | null = null;
    const onScroll = (event: Event) => {
      // Scrolling a menu, the sidebar or a comments panel can't move the slot.
      const scroller = event.target;
      if (slot && scroller instanceof Element && !scroller.contains(slot)) return;
      if (scrollRaf !== null) return;
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = null;
        sync();
      });
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });

    // Late layout (fonts, images, side panels) can move the slot for a few
    // frames after a route/mode change; each settle tick also writes
    // imperatively through sync().
    let settleCount = 0;
    let settleRaf = window.requestAnimationFrame(function settle() {
      sync();
      if (++settleCount < 8) settleRaf = window.requestAnimationFrame(settle);
    });

    return () => {
      observer.disconnect();
      // Fullscreen uses insets, and the floating layout writes its own transform after this.
      if (frameRef.current) frameRef.current.style.transform = "";
      lastSlotBoundsRef.current = null;
      publishBelowTopbar(false);
      if (resizeRaf !== null) window.cancelAnimationFrame(resizeRaf);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("scroll", onScroll, { capture: true });
      if (scrollRaf !== null) window.cancelAnimationFrame(scrollRaf);
      window.cancelAnimationFrame(settleRaf);
    };
  }, [isFloating, isPoppedOut, isVideoFullscreen, currentVideo?.id, location.pathname]);

  // Every fullscreen starts with the whole picture; a panel opens only when asked for there.
  useEffect(() => {
    setFullscreenPanel(null);
  }, [isVideoFullscreen, setFullscreenPanel]);

  // Runs in the same commit as the layout swap, before the slot tracker snaps the frame.
  const shownTheaterRef = useRef(isTheaterMode);
  useLayoutEffect(() => {
    if (shownTheaterRef.current === isTheaterMode) return;
    shownTheaterRef.current = isTheaterMode;
    const frame = frameRef.current;
    if (!frame || isFloating || isPoppedOut || isVideoFullscreen) return;
    const from = frame.getBoundingClientRect();
    const to = readSlotBounds();
    if (!to || from.width <= 0) return;
    for (const layer of [frame, glowHostRef.current]) {
      if (!layer) continue;
      layer.style.transform = `translate3d(${to.left}px, ${to.top}px, 0)`;
      layer.style.width = `${to.width}px`;
      layer.style.height = `${to.height}px`;
    }
    lastSlotBoundsRef.current = to;
    setSlotBounds(to);
    glideFrame(frame, { top: from.top, left: from.left, width: from.width, height: from.height }, to, isTheaterMode);
    // The glow can't glide with the picture from a separate layer, so it fades in at the new place.
    const host = glowHostRef.current;
    const duration = motionMs("--motion-layout");
    if (host && duration > 0 && typeof host.animate === "function") {
      host.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: MOTION_EASE });
    }
  }, [isTheaterMode, isFloating, isPoppedOut, isVideoFullscreen]);

  useEffect(() => {
    const previousPath = previousPathRef.current;
    if (previousPath === location.pathname) return;
    previousPathRef.current = location.pathname;

    // The route renders in a transition, so values from this render can be a
    // step behind the store; decide from the store as it is now.
    const player = usePlayerStore.getState();
    const action = decideRouteChangePlayerAction({
      previousWatchId: watchVideoIdFromPath(previousPath),
      nextWatchId: watchVideoIdFromPath(location.pathname),
      currentVideoId: player.currentVideo?.id ?? null,
      videoPlayerMode: player.videoPlayerMode,
      autoPipEnabled,
      tabSwitch: useTabsStore.getState().cause === "tab",
    });
    if (action === "expand") expandVideoPlayer();
    else if (action === "enter-pip") enterVideoPip("auto");
    else if (action === "dismiss") dismissVideoPlayer();
  }, [location.pathname, autoPipEnabled, enterVideoPip, expandVideoPlayer, dismissVideoPlayer]);

  const expandFromFloating = useCallback(() => {
    // A store handoff can request expansion before React has rendered its video.
    const video = usePlayerStore.getState().currentVideo;
    if (!video || expandPlayerInOwnerTab()) return;
    expandVideoPlayer();
    navigate(`/watch/${video.id}`);
  }, [expandVideoPlayer, navigate]);

  useEffect(() => {
    window.addEventListener("flow-video-expand-request", expandFromFloating);
    return () => window.removeEventListener("flow-video-expand-request", expandFromFloating);
  }, [expandFromFloating]);

  // When the user explicitly clears playback+queue while on a Watch page,
  // move off /watch/:id so Watch's route-sync does not immediately reload it.
  useEffect(() => {
    const onCleared = () => {
      if (watchVideoIdFromPath(location.pathname)) {
        navigate("/player", { replace: true });
      }
    };
    window.addEventListener(PLAYER_CLEARED_EVENT, onCleared);
    return () => window.removeEventListener(PLAYER_CLEARED_EVENT, onCleared);
  }, [location.pathname, navigate]);

  const frameStyle = useMemo(() => {
    if (isVideoFullscreen) {
      return {
        inset: 0,
        width: "100%",
        height: "100%",
      } as const;
    }

    if (isFloating) {
      return {
        top: pipSurface.layout.y,
        left: pipSurface.layout.x,
        height: pipSurface.layout.height,
        width: pipSurface.layout.width,
      } as const;
    }

    if (!slotBounds) {
      return {
        opacity: 0,
        pointerEvents: "none" as const,
      };
    }

    return {
      top: 0,
      left: 0,
      width: `${slotBounds.width}px`,
      height: `${slotBounds.height}px`,
      willChange: "transform",
    };
  }, [isFloating, isVideoFullscreen, slotBounds, pipSurface.layout]);

  const videoIdForPlayer = unmountedForAudioOnly ? null : (currentVideo?.id ?? null);
  const playerNode = useMemo(
    () =>
      videoIdForPlayer ? (
        <FlowPlayerCore
          videoId={videoIdForPlayer}
          videoDetails={cachedDetails}
          onEnded={() => dispatchMixedMediaEnded("video")}
        />
      ) : null,
    [videoIdForPlayer, cachedDetails],
  );

  const handleWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    if (isVideoFullscreen) return;

    let el = e.target as HTMLElement | null;
    const root = frameRef.current;
    while (el && el !== root) {
      if (el.scrollHeight > el.clientHeight) {
        const style = window.getComputedStyle(el);
        if (style.overflowY === "auto" || style.overflowY === "scroll") {
          return;
        }
      }
      el = el.parentElement;
    }

    const scroller =
      document.querySelector<HTMLElement>("main.overflow-y-auto")
      ?? document.querySelector<HTMLElement>("main");
    if (!scroller) return;

    let deltaY = e.deltaY;
    let deltaX = e.deltaX;
    if (e.deltaMode === 1) {
      deltaY *= 20;
      deltaX *= 20;
    } else if (e.deltaMode === 2) {
      deltaY *= scroller.clientHeight;
      deltaX *= scroller.clientWidth;
    }

    scroller.scrollBy({
      top: deltaY,
      left: deltaX,
      behavior: "auto",
    });
  }, [isVideoFullscreen]);

  if (!currentVideo || isPoppedOut || unmountedForAudioOnly) return null;
  const docked = !isFloating && !isVideoFullscreen;

  return (
    <>
      <SensoryAdvisory videoId={currentVideo.id} />
      {docked && (
        <div
          ref={bindGlowHost}
          aria-hidden="true"
          className={`pointer-events-none fixed z-30 bg-chrome-black ${isTheaterMode ? "" : "rounded-xl"}`}
          style={frameStyle}
        />
      )}
      <div data-flow-player-surface="video"
        ref={frameRef}
        onWheel={handleWheel}
        className={
          isVideoFullscreen
            ? "fixed z-[300] flex overflow-hidden bg-chrome-black"
            : isFloating
            ? "group fixed z-50 overflow-hidden rounded-xl border border-chrome-white/10 bg-chrome-black"
            : isTheaterMode
            ? "fixed z-[32]"
            : "fixed z-[32] rounded-xl"
        }
        style={frameStyle}
        dir="ltr"
      >
        {isFloating && (
          <>
            <button
              type="button"
              aria-label={getString("surface_drag")}
              title={getString("surface_drag")}
              onPointerDown={pipSurface.beginMove}
              onKeyDown={pipSurface.keyboardMove}
              onPointerEnter={() => setOverButtons(true)}
              onPointerLeave={() => setOverButtons(false)}
              className={`absolute left-2 top-2 z-40 grid h-7 w-7 touch-none place-items-center rounded-full bg-chrome-black/80 text-chrome-white transition-opacity duration-200 ease-out hover:bg-chrome-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${chromeShown ? "opacity-100" : "pointer-events-none opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100"}`}
            >
              <GripHorizontal size={16} />
            </button>
            <div
              onPointerEnter={() => setOverButtons(true)}
              onPointerLeave={() => setOverButtons(false)}
              className={`absolute right-2 top-2 z-40 flex items-center gap-1 rounded-full bg-chrome-black/80 p-1 transition-opacity duration-200 ease-out focus-within:pointer-events-auto focus-within:opacity-100 ${chromeShown ? "opacity-100" : "pointer-events-none opacity-0"}`}
            >
            <button type="button" aria-label={getString("surface_reset")} title={getString("surface_reset")} onClick={pipSurface.reset} className="grid h-7 w-7 place-items-center rounded-full text-chrome-white hover:bg-chrome-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><RotateCcw size={15} /></button>
            <button
              type="button"
              aria-label={getString("player_expand_video")}
              onClick={expandFromFloating}
              className="grid h-7 w-7 place-items-center rounded-full text-chrome-white hover:bg-chrome-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Maximize2 size={16} />
            </button>
            <button
              type="button"
              aria-label={getString("player_close_video")}
              onClick={dismissVideoPlayer}
              className="grid h-7 w-7 place-items-center rounded-full text-chrome-white hover:bg-chrome-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <X size={16} />
            </button>
            </div>
          </>
        )}
        <div className={isVideoFullscreen ? "group h-full min-w-0 flex-1" : "group h-full w-full"}>
          <AmbientGlowHostContext.Provider value={docked ? glowHost : null}>{playerNode}</AmbientGlowHostContext.Provider>
        </div>
        {isVideoFullscreen && <FullscreenPanelHost />}
        {isFloating && <div role="separator" tabIndex={0} aria-label={getString("surface_resize")} onPointerDown={pipSurface.beginResize} onKeyDown={pipSurface.keyboardResize} className="absolute bottom-0 right-0 z-40 h-5 w-5 cursor-nwse-resize focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" />}
      </div>

      {isVideoFullscreenTransitioning && (
        <div className="pointer-events-none fixed inset-0 z-[400] bg-chrome-black" />
      )}
    </>
  );
}
