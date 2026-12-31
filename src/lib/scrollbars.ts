import { useCallback, useEffect } from "react";
import { SETTINGS } from "./settings/schema";
import { useBoolPref, usePreference } from "./usePreference";
import { useAppSettingsStore } from "../store/useAppSettingsStore";

export const SCROLLBAR_STYLES = ["deviant-pink", "native", "hidden"] as const;
export type ScrollbarStyle = (typeof SCROLLBAR_STYLES)[number];

export const SCROLLBAR_WIDTH_MIN = 24;
export const SCROLLBAR_WIDTH_MAX = 64;
export const SCROLLBAR_WIDTH_DEFAULT = 50;

/** Nested panes (side menus, dialogs, inner lists) get a smaller bar than the main
 *  scroller — still wide enough to grab with a mouse or a finger. */
export const SCROLLBAR_NESTED_WIDTH_MIN = 20;
export const SCROLLBAR_NESTED_WIDTH_MAX = 48;
export const SCROLLBAR_NESTED_WIDTH_DEFAULT = 30;

/** Pointer drag moves scroll at half speed (0.5×) for steady, finger-friendly precision. */
export const SCROLLBAR_DRAG_SPEED = 0.5;

export function isScrollbarStyle(value: string): value is ScrollbarStyle {
  return (SCROLLBAR_STYLES as readonly string[]).includes(value);
}

export function resolveScrollbarStyle(value: string | undefined): ScrollbarStyle {
  return value && isScrollbarStyle(value) ? value : "deviant-pink";
}

export function clampScrollbarWidth(value: number | string | undefined): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return SCROLLBAR_WIDTH_DEFAULT;
  return Math.min(SCROLLBAR_WIDTH_MAX, Math.max(SCROLLBAR_WIDTH_MIN, Math.round(numeric)));
}

export function clampNestedScrollbarWidth(value: number | string | undefined): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return SCROLLBAR_NESTED_WIDTH_DEFAULT;
  return Math.min(SCROLLBAR_NESTED_WIDTH_MAX, Math.max(SCROLLBAR_NESTED_WIDTH_MIN, Math.round(numeric)));
}

/**
 * Resolves the active scrollbar mode from the off switch (`shown`) and style choice.
 * Turning the off switch off always hides scrollbars while remembering the saved style.
 */
export function effectiveScrollbarStyle(shown: boolean, style: ScrollbarStyle): ScrollbarStyle {
  if (!shown) return "hidden";
  return style;
}

export interface ThumbMetrics {
  /** Whether the container has scrollable overflow on this axis. */
  scrollable: boolean;
  /** Maximum scroll offset (`scrollSize - clientSize`). */
  maxScroll: number;
  /** Scroll progress percentage `0..100`. */
  percent: number;
  /** Thumb length in pixels along the track axis. */
  thumbLength: number;
  /** Thumb offset in pixels from the start of the track. */
  thumbOffset: number;
  /** Maximum thumb travel in pixels (`trackLength - thumbLength`). */
  maxThumbTravel: number;
}

/**
 * Computes finger-friendly thumb geometry for a given track and scrollport.
 * Ensures the thumb is at least `minThumbLength` px long so it stays easy to grab.
 */
export function computeThumbMetrics(
  scrollPos: number,
  scrollSize: number,
  clientSize: number,
  trackLength: number,
  minThumbLength: number,
): ThumbMetrics {
  const maxScroll = Math.max(0, scrollSize - clientSize);
  const safeTrack = Math.max(0, trackLength);
  if (maxScroll <= 1 || safeTrack <= 0 || scrollSize <= 0) {
    return {
      scrollable: false,
      maxScroll: 0,
      percent: 0,
      thumbLength: safeTrack,
      thumbOffset: 0,
      maxThumbTravel: 0,
    };
  }
  const clampedPos = Math.min(maxScroll, Math.max(0, scrollPos));
  const proportional = (clientSize / scrollSize) * safeTrack;
  const thumbLength = Math.min(safeTrack, Math.max(minThumbLength, Math.round(proportional)));
  const maxThumbTravel = Math.max(0, safeTrack - thumbLength);
  const ratio = clampedPos / maxScroll;
  return {
    scrollable: true,
    maxScroll,
    percent: Math.round(ratio * 100),
    thumbLength,
    thumbOffset: Math.round(ratio * maxThumbTravel),
    maxThumbTravel,
  };
}

/**
 * Converts a pointer drag delta along the track into a scroll position delta at half speed (0.5×).
 */
export function computeHalfSpeedScrollDelta(
  pointerDeltaPx: number,
  maxThumbTravel: number,
  maxScroll: number,
  dragSpeed = SCROLLBAR_DRAG_SPEED,
): number {
  if (maxThumbTravel <= 0 || maxScroll <= 0) return 0;
  return (pointerDeltaPx / maxThumbTravel) * maxScroll * dragSpeed;
}

/**
 * WebKit keeps a scroller's bar at the width it was built with until the scroller is rebuilt,
 * which turning its vertical overflow off and on again does. Scroll positions are put back.
 */
function rebuildScrollers(root: HTMLElement): void {
  const scrollers = [...root.querySelectorAll<HTMLElement>("*")].filter((element) =>
    /auto|scroll/.test(getComputedStyle(element).overflowY),
  );
  for (const element of scrollers) {
    const { scrollTop, scrollLeft } = element;
    const inline = element.style.overflowY;
    element.style.overflowY = "hidden";
    void element.offsetWidth;
    element.style.overflowY = inline;
    element.scrollTop = scrollTop;
    element.scrollLeft = scrollLeft;
  }
}

export interface ScrollbarApplyOptions {
  style: ScrollbarStyle;
  width?: number;
  /** Width for nested/inner scrollers; published as `--dd-scrollbar-nested-width`. */
  nestedWidth?: number;
}

/** Upstream's thin/wide size choice (#975); wide only marks the root while bars show. */
export type ScrollbarSize = "thin" | "wide";

/**
 * Marks the document root for App.css's scrollbar rules and publishes `--dd-scrollbar-width`.
 * Accepts either a boolean (legacy toggle: true -> "deviant-pink", false -> "hidden")
 * or `{ style, width }`, plus upstream's optional thin/wide size as a third argument.
 */
export function applyScrollbars(
  root: HTMLElement,
  config: boolean | ScrollbarApplyOptions,
  size: ScrollbarSize = "thin",
): void {
  const style: ScrollbarStyle =
    typeof config === "boolean" ? (config ? "deviant-pink" : "hidden") : config.style;
  const width = clampScrollbarWidth(typeof config === "boolean" ? SCROLLBAR_WIDTH_DEFAULT : config.width);
  const nestedWidth = clampNestedScrollbarWidth(
    typeof config === "boolean" ? SCROLLBAR_NESTED_WIDTH_DEFAULT : config.nestedWidth,
  );
  const nextWidthVar = `${width}px`;
  const nextNestedWidthVar = `${nestedWidth}px`;
  const shown = style !== "hidden";
  const wide = shown && size === "wide";
  const prevStyle = root.dataset.scrollbars;
  const prevWidthVar = root.style.getPropertyValue("--dd-scrollbar-width");
  const prevNestedWidthVar = root.style.getPropertyValue("--dd-scrollbar-nested-width");
  const prevWide = root.dataset.scrollbarSize === "wide";
  const nextAttr = shown ? style : undefined;

  if (prevStyle === nextAttr && prevWidthVar === nextWidthVar && prevNestedWidthVar === nextNestedWidthVar && prevWide === wide) return;
  if (prevWidthVar !== nextWidthVar) {
    root.style.setProperty("--dd-scrollbar-width", nextWidthVar);
  }
  if (prevNestedWidthVar !== nextNestedWidthVar) {
    root.style.setProperty("--dd-scrollbar-nested-width", nextNestedWidthVar);
  }
  if (nextAttr) root.dataset.scrollbars = nextAttr;
  else delete root.dataset.scrollbars;
  if (wide) root.dataset.scrollbarSize = "wide";
  else delete root.dataset.scrollbarSize;
  rebuildScrollers(root);
}

export interface ScrollbarSettingsState {
  /** Off switch: false forces scrollbars hidden regardless of selected style. */
  enabled: boolean;
  /** Stored style preference (`deviant-pink` | `native` | `hidden`). */
  style: ScrollbarStyle;
  /** Effective active style after applying the off switch. */
  effectiveStyle: ScrollbarStyle;
  /** Bar/thumb/arrow width in px (24–64, default 50). */
  width: number;
  /** Bar/thumb/arrow width for nested scrollers in px (20–48, default 30). */
  nestedWidth: number;
  setEnabled: (next: boolean) => void;
  setStyle: (next: ScrollbarStyle) => void;
  setWidth: (next: number) => void;
  setNestedWidth: (next: number) => void;
}

/** Reads and updates the persisted scrollbar settings. */
export function useScrollbarSettings(): ScrollbarSettingsState {
  const [enabled, setRawEnabled] = useBoolPref(SETTINGS.SHOW_SCROLLBARS, true);
  const [rawStyle, setRawStyle] = usePreference(SETTINGS.SCROLLBAR_STYLE, "deviant-pink");
  const [rawWidth, setRawWidth] = usePreference(SETTINGS.SCROLLBAR_WIDTH, String(SCROLLBAR_WIDTH_DEFAULT));
  const [rawNestedWidth, setRawNestedWidth] = usePreference(
    SETTINGS.SCROLLBAR_NESTED_WIDTH,
    String(SCROLLBAR_NESTED_WIDTH_DEFAULT),
  );

  const style = resolveScrollbarStyle(rawStyle);
  const width = clampScrollbarWidth(rawWidth);
  const nestedWidth = clampNestedScrollbarWidth(rawNestedWidth);
  const effectiveStyle = effectiveScrollbarStyle(enabled, style);

  const setEnabled = useCallback(
    (next: boolean) => {
      setRawEnabled(next);
      if (next && style === "hidden") {
        setRawStyle("deviant-pink");
      }
    },
    [setRawEnabled, setRawStyle, style],
  );

  const setStyle = useCallback(
    (next: ScrollbarStyle) => {
      setRawStyle(next);
      if (next === "hidden") {
        if (enabled) setRawEnabled(false);
      } else if (!enabled) {
        setRawEnabled(true);
      }
    },
    [enabled, setRawEnabled, setRawStyle],
  );

  const setWidth = useCallback(
    (next: number) => {
      setRawWidth(String(clampScrollbarWidth(next)));
    },
    [setRawWidth],
  );

  const setNestedWidth = useCallback(
    (next: number) => {
      setRawNestedWidth(String(clampNestedScrollbarWidth(next)));
    },
    [setRawNestedWidth],
  );

  return { enabled, style, effectiveStyle, width, nestedWidth, setEnabled, setStyle, setWidth, setNestedWidth };
}

/** Follows Settings > Appearance > Scrollbars, including upstream's Scrollbar size. */
export function useScrollbars(): void {
  const { effectiveStyle, width, nestedWidth } = useScrollbarSettings();
  const [size] = usePreference(SETTINGS.SCROLLBAR_SIZE, "thin");
  const loaded = useAppSettingsStore((state) => state.loaded);
  useEffect(() => {
    if (loaded) applyScrollbars(document.documentElement, { style: effectiveStyle, width, nestedWidth }, size === "wide" ? "wide" : "thin");
  }, [loaded, effectiveStyle, width, nestedWidth, size]);
}
