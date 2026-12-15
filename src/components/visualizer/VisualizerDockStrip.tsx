import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import {
  VISUALIZER_DOCK_HEIGHT_DEFAULT,
  VISUALIZER_DOCK_HEIGHT_MIN,
  clampVisualizerDockHeight,
} from "../../lib/audio/visualizer";
import { releaseVideoAnalyser } from "../../lib/audio/videoAnalyser";
import { getString } from "../../lib/i18n/index";
import { SETTINGS } from "../../lib/settings/schema";
import { useBoolPref } from "../../lib/usePreference";
import {
  openVisualizerCustomizer,
  setVisualizerDockReservedHeight,
  useVisualizerConfig,
  useVisualizerUi,
} from "../../lib/useVisualizer";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";
import { usePlayerStore } from "../../store/usePlayerStore";
import { VisualizerCanvas } from "./VisualizerCanvas";

export interface VisualizerDockStripProps {
  /** Where the strip is mounted so only one docked strip is active at a time. */
  placement: "full-player" | "app-shell";
  surface?: "music" | "video";
}

const KEY_STEP = 16;
const KEY_PAGE_STEP = 48;

export function VisualizerDockStrip({ placement, surface: override }: VisualizerDockStripProps) {
  const [config, saveConfig] = useVisualizerConfig();
  const selectedSurface = useVisualizerUi((state) => state.surface);
  const customizerOpen = useVisualizerUi((state) => state.open);
  const surface = override ?? selectedSurface;
  const [simple] = useBoolPref(SETTINGS.SIMPLIFIED_VIEW_ENABLED);
  const [focus] = useBoolPref(SETTINGS.SENSORY_FOCUS_ENABLED);
  const music = useMusicPlayerStore((state) => state.currentTrack);
  const musicViewState = useMusicPlayerStore((state) => state.viewState);
  const video = usePlayerStore((state) => state.currentVideo);

  const [viewportHeight, setViewportHeight] = useState(() =>
    typeof window !== "undefined" ? window.innerHeight : 900,
  );
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const dragRef = useRef<{ pointerId: number; startY: number; startHeight: number; current: number } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const fullPlayerOpen = music !== null && musicViewState !== "dock";
  const hasMedia = surface === "music" ? !!music : !!video;
  const visible =
    config.enabled &&
    config.mode === "docked" &&
    !simple &&
    !focus &&
    hasMedia &&
    (placement === "full-player" || !fullPlayerOpen);

  const maxHeight = clampVisualizerDockHeight(Number.MAX_SAFE_INTEGER, viewportHeight);
  const effectiveHeight = clampVisualizerDockHeight(dragHeight ?? config.dockHeight, viewportHeight);

  useLayoutEffect(() => {
    if (placement !== "app-shell") return;
    setVisualizerDockReservedHeight(visible ? effectiveHeight : 0);
    return () => setVisualizerDockReservedHeight(0);
  }, [placement, visible, effectiveHeight]);

  if (!visible) return null;

  const commitHeight = (next: number) => {
    const clamped = clampVisualizerDockHeight(next, viewportHeight);
    saveConfig({ ...config, dockHeight: clamped });
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: effectiveHeight,
      current: effectiveHeight,
    };
    setDragHeight(effectiveHeight);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = clampVisualizerDockHeight(drag.startHeight + (drag.startY - event.clientY), viewportHeight);
    drag.current = next;
    setDragHeight(next);
  };

  const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    setDragHeight(null);
    commitHeight(drag.current);
  };

  const onResizeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (event.key === "ArrowUp") next = effectiveHeight + KEY_STEP;
    else if (event.key === "ArrowDown") next = effectiveHeight - KEY_STEP;
    else if (event.key === "PageUp") next = effectiveHeight + KEY_PAGE_STEP;
    else if (event.key === "PageDown") next = effectiveHeight - KEY_PAGE_STEP;
    else if (event.key === "Home") next = VISUALIZER_DOCK_HEIGHT_MIN;
    else if (event.key === "End") next = maxHeight;
    else if (event.key === "Enter" || event.key === "0") next = VISUALIZER_DOCK_HEIGHT_DEFAULT;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    commitHeight(next);
  };

  const hideStrip = () => {
    saveConfig({ ...config, enabled: false });
    if (surface === "video" && !customizerOpen) {
      useVisualizerUi.setState({ analyser: null });
      void releaseVideoAnalyser();
    }
  };

  return (
    <section
      data-visualizer-dock="true"
      data-visualizer-placement={placement}
      data-sensory-essential="true"
      data-sheet-drag-ignore
      aria-label={getString("visualizer_docked")}
      style={{ height: effectiveHeight }}
      className="visualizer-dock-strip relative z-30 flex w-full shrink-0 flex-col border-t border-outline-variant bg-background text-on-surface select-none"
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={getString("visualizer_dock_resize")}
        aria-valuemin={VISUALIZER_DOCK_HEIGHT_MIN}
        aria-valuemax={maxHeight}
        aria-valuenow={effectiveHeight}
        tabIndex={0}
        data-visualizer-dock-handle="true"
        data-tooltip={getString("visualizer_dock_resize")}
        data-tooltip-detail={getString("visualizer_dock_resize_detail")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onDoubleClick={() => commitHeight(VISUALIZER_DOCK_HEIGHT_DEFAULT)}
        onKeyDown={onResizeKeyDown}
        className="visualizer-dock-handle flex h-3.5 w-full shrink-0 cursor-ns-resize touch-none items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
      >
        <span aria-hidden="true" className="visualizer-dock-grip h-1 w-12 rounded-full bg-outline-variant" />
      </div>

      <div className="flex min-h-0 flex-1 items-stretch gap-2 px-3 pb-2">
        <div className="min-h-0 flex-1 overflow-hidden">
          <VisualizerCanvas config={config} surface={surface} />
        </div>

        <div className="flex shrink-0 flex-col items-center justify-center gap-1.5">
          <button
            type="button"
            data-player-control="visualizer"
            aria-label={getString("visualizer_customize")}
            aria-haspopup="dialog"
            data-tooltip={getString("visualizer_customize")}
            data-tooltip-detail={getString("visualizer_dock_customize_detail")}
            onClick={openVisualizerCustomizer}
            className="visualizer-dock-btn grid h-7 w-7 place-items-center rounded-full border border-outline-variant bg-surface-container text-on-surface"
          >
            <SlidersHorizontal size={15} />
          </button>
          <button
            type="button"
            aria-label={getString("visualizer_close")}
            data-tooltip={getString("visualizer_close")}
            data-tooltip-detail={getString("visualizer_dock_close_detail")}
            onClick={hideStrip}
            className="visualizer-dock-btn grid h-7 w-7 place-items-center rounded-full border border-outline-variant bg-surface-container text-on-surface"
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </section>
  );
}
