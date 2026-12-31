import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import { getString } from "../../lib/i18n/index";
import {
  clampNestedScrollbarWidth,
  clampScrollbarWidth,
  computeHalfSpeedScrollDelta,
  computeThumbMetrics,
  SCROLLBAR_DRAG_SPEED,
  useScrollbarSettings,
  type ScrollbarStyle,
  type ThumbMetrics,
} from "../../lib/scrollbars";
import { SETTINGS } from "../../lib/settings/schema";
import { useBoolPref } from "../../lib/usePreference";

export interface ScrollbarLiveMetrics {
  scrollPos: number;
  maxScroll: number;
  percent: number;
  scrollable: boolean;
}

export interface DeviantScrollbarProps {
  targetRef: RefObject<HTMLElement | null>;
  orientation?: "vertical" | "horizontal";
  /** "nested" sizes the rail from the nested-width setting (side menus, dialogs, inner lists). */
  size?: "main" | "nested";
  styleOverride?: ScrollbarStyle;
  widthOverride?: number;
  /** Reserves the bar's gutter width/height even when not overflowing so content is never covered. */
  reserveGutter?: boolean;
  controlsId?: string;
  className?: string;
  onMetricsChange?: (metrics: ScrollbarLiveMetrics) => void;
}

const INITIAL_METRICS: ThumbMetrics = {
  scrollable: false,
  maxScroll: 0,
  percent: 0,
  thumbLength: 44,
  thumbOffset: 0,
  maxThumbTravel: 0,
};

function prefersReducedMotionNow(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function scrollElementBy(
  element: HTMLElement,
  orientation: "vertical" | "horizontal",
  delta: number,
  safeMotion: boolean,
): void {
  const behavior: ScrollBehavior = safeMotion ? "auto" : "smooth";
  if (typeof element.scrollBy === "function") {
    if (orientation === "vertical") element.scrollBy({ top: delta, behavior });
    else element.scrollBy({ left: delta, behavior });
    return;
  }
  if (orientation === "vertical") element.scrollTop = Math.max(0, element.scrollTop + delta);
  else element.scrollLeft = Math.max(0, element.scrollLeft + delta);
}

function scrollElementTo(
  element: HTMLElement,
  orientation: "vertical" | "horizontal",
  pos: number,
  safeMotion: boolean,
): void {
  const behavior: ScrollBehavior = safeMotion ? "auto" : "smooth";
  if (typeof element.scrollTo === "function") {
    if (orientation === "vertical") element.scrollTo({ top: pos, behavior });
    else element.scrollTo({ left: pos, behavior });
    return;
  }
  if (orientation === "vertical") element.scrollTop = pos;
  else element.scrollLeft = pos;
}

export function DeviantScrollbar({
  targetRef,
  orientation = "vertical",
  size = "main",
  styleOverride,
  widthOverride,
  reserveGutter = true,
  controlsId,
  className = "",
  onMetricsChange,
}: DeviantScrollbarProps) {
  const settings = useScrollbarSettings();
  const [safeMotionPref] = useBoolPref(SETTINGS.SAFE_MOTION_ENABLED, false);
  const safeMotion = safeMotionPref || prefersReducedMotionNow();

  const activeStyle = styleOverride ?? settings.effectiveStyle;
  const barWidth =
    size === "nested"
      ? clampNestedScrollbarWidth(widthOverride ?? settings.nestedWidth)
      : clampScrollbarWidth(widthOverride ?? settings.width);
  const isVertical = orientation === "vertical";

  const trackRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState<ThumbMetrics>(INITIAL_METRICS);
  const [scrollPos, setScrollPos] = useState(0);
  const [dragging, setDragging] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startPointer: number;
    startScroll: number;
    maxThumbTravel: number;
    maxScroll: number;
  } | null>(null);

  const repeatDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const repeatIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const onMetricsRef = useRef(onMetricsChange);
  onMetricsRef.current = onMetricsChange;

  const stopRepeat = useCallback(() => {
    if (repeatDelayRef.current) clearTimeout(repeatDelayRef.current);
    if (repeatIntervalRef.current) clearInterval(repeatIntervalRef.current);
    repeatDelayRef.current = null;
    repeatIntervalRef.current = null;
  }, []);

  useEffect(() => stopRepeat, [stopRepeat]);

  const measure = useCallback(() => {
    const target = targetRef.current;
    if (!target) return;
    const pos = isVertical ? target.scrollTop : target.scrollLeft;
    const scrollSize = isVertical ? target.scrollHeight : target.scrollWidth;
    const clientSize = isVertical ? target.clientHeight : target.clientWidth;
    const trackEl = trackRef.current;
    const measuredTrack = trackEl
      ? (isVertical ? trackEl.clientHeight : trackEl.clientWidth)
      : Math.max(0, clientSize - barWidth * 2);
    const trackLength = measuredTrack > 0 ? measuredTrack : Math.max(0, clientSize - barWidth * 2);
    const minThumb = Math.max(44, barWidth);
    const next = computeThumbMetrics(pos, scrollSize, clientSize, trackLength, minThumb);
    setScrollPos(pos);
    setMetrics(next);
    onMetricsRef.current?.({
      scrollPos: Math.round(pos),
      maxScroll: Math.round(next.maxScroll),
      percent: next.percent,
      scrollable: next.scrollable,
    });
  }, [barWidth, isVertical, targetRef]);

  useEffect(() => {
    if (activeStyle !== "deviant-pink") return;
    const target = targetRef.current;
    if (!target) return;
    measure();

    const onScroll = () => measure();
    target.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => measure());
      ro.observe(target);
      if (trackRef.current) ro.observe(trackRef.current);
    }

    let mo: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined") {
      mo = new MutationObserver(() => measure());
      mo.observe(target, { childList: true, subtree: true });
    }

    return () => {
      target.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [activeStyle, measure, targetRef]);

  if (activeStyle !== "deviant-pink") return null;
  if (!reserveGutter && !metrics.scrollable) return null;

  const stepScroll = (direction: -1 | 1) => {
    const target = targetRef.current;
    if (!target) return;
    const viewport = isVertical ? target.clientHeight : target.clientWidth;
    const step = Math.max(80, Math.round(viewport * 0.25));
    scrollElementBy(target, orientation, direction * step, safeMotion);
    measure();
  };

  const beginArrowHold = (direction: -1 | 1) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    stopRepeat();
    repeatDelayRef.current = setTimeout(() => {
      repeatIntervalRef.current = setInterval(() => stepScroll(direction), 90);
    }, 320);
  };

  const handleTrackClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target !== trackRef.current) return;
    const target = targetRef.current;
    const track = trackRef.current;
    if (!target || !track || !metrics.scrollable) return;
    const rect = track.getBoundingClientRect();
    const clickPos = isVertical ? event.clientY - rect.top : event.clientX - rect.left;
    const thumbCenter = metrics.thumbOffset + metrics.thumbLength / 2;
    const direction = clickPos < thumbCenter ? -1 : 1;
    const viewport = isVertical ? target.clientHeight : target.clientWidth;
    const pageStep = Math.max(120, Math.round(viewport * 0.85));
    scrollElementBy(target, orientation, direction * pageStep, safeMotion);
    measure();
  };

  const handleThumbPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !metrics.scrollable) return;
    const target = targetRef.current;
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const startScroll = isVertical ? target.scrollTop : target.scrollLeft;
    dragRef.current = {
      pointerId: event.pointerId,
      startPointer: isVertical ? event.clientY : event.clientX,
      startScroll,
      maxThumbTravel: metrics.maxThumbTravel,
      maxScroll: metrics.maxScroll,
    };
    setDragging(true);
  };

  const handleThumbPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const target = targetRef.current;
    if (!drag || !target || event.pointerId !== drag.pointerId) return;
    const currentPointer = isVertical ? event.clientY : event.clientX;
    const pointerDelta = currentPointer - drag.startPointer;
    const scrollDelta = computeHalfSpeedScrollDelta(
      pointerDelta,
      drag.maxThumbTravel,
      drag.maxScroll,
      SCROLLBAR_DRAG_SPEED,
    );
    const nextScroll = Math.min(drag.maxScroll, Math.max(0, drag.startScroll + scrollDelta));
    if (isVertical) target.scrollTop = nextScroll;
    else target.scrollLeft = nextScroll;
    measure();
  };

  const endThumbDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || event.pointerId !== dragRef.current.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore if capture was already released.
    }
  };

  const handleThumbKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = targetRef.current;
    if (!target || !metrics.scrollable) return;
    const viewport = isVertical ? target.clientHeight : target.clientWidth;
    const pageStep = Math.max(120, Math.round(viewport * 0.85));
    if ((isVertical && event.key === "ArrowUp") || (!isVertical && event.key === "ArrowLeft")) {
      event.preventDefault();
      stepScroll(-1);
    } else if ((isVertical && event.key === "ArrowDown") || (!isVertical && event.key === "ArrowRight")) {
      event.preventDefault();
      stepScroll(1);
    } else if (event.key === "PageUp") {
      event.preventDefault();
      scrollElementBy(target, orientation, -pageStep, safeMotion);
      measure();
    } else if (event.key === "PageDown") {
      event.preventDefault();
      scrollElementBy(target, orientation, pageStep, safeMotion);
      measure();
    } else if (event.key === "Home") {
      event.preventDefault();
      scrollElementTo(target, orientation, 0, safeMotion);
      measure();
    } else if (event.key === "End") {
      event.preventDefault();
      scrollElementTo(target, orientation, metrics.maxScroll, safeMotion);
      measure();
    }
  };

  const atStart = !metrics.scrollable || scrollPos <= 0;
  const atEnd = !metrics.scrollable || scrollPos >= metrics.maxScroll - 1;
  const iconSize = Math.max(14, Math.min(28, Math.round(barWidth * 0.48)));

  const startLabel = getString(isVertical ? "scrollbar_arrow_up" : "scrollbar_arrow_left");
  const endLabel = getString(isVertical ? "scrollbar_arrow_down" : "scrollbar_arrow_right");
  const arrowDetail = getString("scrollbar_arrow_detail");
  const thumbLabel = getString(isVertical ? "scrollbar_thumb_vertical" : "scrollbar_thumb_horizontal");
  const thumbDetail = getString("scrollbar_thumb_detail");

  const railStyle: CSSProperties = isVertical
    ? { width: `${barWidth}px`, minWidth: `${barWidth}px` }
    : { height: `${barWidth}px`, minHeight: `${barWidth}px` };

  const arrowStyle: CSSProperties = {
    width: `${barWidth}px`,
    height: `${barWidth}px`,
  };

  const thumbStyle: CSSProperties = isVertical
    ? {
        height: `${metrics.thumbLength}px`,
        transform: `translateY(${metrics.thumbOffset}px)`,
      }
    : {
        width: `${metrics.thumbLength}px`,
        transform: `translateX(${metrics.thumbOffset}px)`,
      };

  return (
    <div
      data-deviant-scrollbar={orientation}
      data-scrollable={metrics.scrollable ? "true" : "false"}
      data-dragging={dragging ? "true" : "false"}
      style={railStyle}
      className={`dd-scrollbar ${isVertical ? "dd-scrollbar--vertical" : "dd-scrollbar--horizontal"} ${className}`}
    >
      <button
        type="button"
        disabled={atStart}
        aria-label={startLabel}
        data-tooltip={startLabel}
        data-tooltip-detail={arrowDetail}
        data-scrollbar-arrow={isVertical ? "up" : "left"}
        style={arrowStyle}
        onClick={() => stepScroll(-1)}
        onPointerDown={beginArrowHold(-1)}
        onPointerUp={stopRepeat}
        onPointerCancel={stopRepeat}
        onPointerLeave={stopRepeat}
        className="dd-scrollbar__arrow"
      >
        {isVertical ? <ChevronUp size={iconSize} aria-hidden="true" /> : <ChevronLeft size={iconSize} aria-hidden="true" />}
      </button>

      <div
        ref={trackRef}
        data-scrollbar-track={orientation}
        onClick={handleTrackClick}
        className="dd-scrollbar__track"
      >
        {metrics.scrollable && (
          <div
            role="scrollbar"
            tabIndex={0}
            aria-orientation={orientation}
            aria-controls={controlsId}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={metrics.percent}
            aria-label={thumbLabel}
            data-tooltip={thumbLabel}
            data-tooltip-detail={thumbDetail}
            data-scrollbar-thumb={orientation}
            style={thumbStyle}
            onPointerDown={handleThumbPointerDown}
            onPointerMove={handleThumbPointerMove}
            onPointerUp={endThumbDrag}
            onPointerCancel={endThumbDrag}
            onLostPointerCapture={endThumbDrag}
            onKeyDown={handleThumbKeyDown}
            className="dd-scrollbar__thumb"
          >
            <span className="dd-scrollbar__grip" aria-hidden="true">
              <span className="dd-scrollbar__grip-line" />
              <span className="dd-scrollbar__grip-line" />
              <span className="dd-scrollbar__grip-line" />
            </span>
          </div>
        )}
      </div>

      <button
        type="button"
        disabled={atEnd}
        aria-label={endLabel}
        data-tooltip={endLabel}
        data-tooltip-detail={arrowDetail}
        data-scrollbar-arrow={isVertical ? "down" : "right"}
        style={arrowStyle}
        onClick={() => stepScroll(1)}
        onPointerDown={beginArrowHold(1)}
        onPointerUp={stopRepeat}
        onPointerCancel={stopRepeat}
        onPointerLeave={stopRepeat}
        className="dd-scrollbar__arrow"
      >
        {isVertical ? <ChevronDown size={iconSize} aria-hidden="true" /> : <ChevronRight size={iconSize} aria-hidden="true" />}
      </button>
    </div>
  );
}
