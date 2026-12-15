import { useLayoutEffect, type RefObject } from "react";

/**
 * Room the bars docked at the bottom of the window take from every page (#794), as Android's
 * `FlowBottomInsets`: the tallest resting bar's height plus its gap to the window's edge, plus
 * 16 px, written to `--app-bottom-inset`. Scrolling areas pad their end by it (`pb-app-chrome`)
 * and toasts rise above it, so the last row of a page can always scroll clear of the bar.
 */
export const BOTTOM_INSET_VAR = "--app-bottom-inset";

/** Android's `flowBottomContentPadding(16.dp)`. */
const CONTENT_GAP_PX = 16;

const reserved = new Map<symbol, number>();

function write(): void {
  if (typeof document === "undefined") return;
  const tallest = Math.max(0, ...reserved.values());
  document.documentElement.style.setProperty(BOTTOM_INSET_VAR, tallest > 0 ? `${tallest + CONTENT_GAP_PX}px` : "0px");
}

export function reserveBottomSpace(key: symbol, px: number): void {
  if (reserved.get(key) === px) return;
  reserved.set(key, px);
  write();
}

export function releaseBottomSpace(key: symbol): void {
  if (!reserved.delete(key)) return;
  write();
}

/**
 * A bar's resting height plus its distance from the window's bottom. Layout values, not its
 * on-screen box, so a bar sliding in or being dragged does not move every page with it.
 */
export function restingSpace(element: HTMLElement): number {
  const bottom = Number.parseFloat(getComputedStyle(element).bottom);
  return Math.max(0, Math.round(element.offsetHeight + (Number.isFinite(bottom) ? bottom : 0)));
}

/**
 * Bottom clearance for a floating surface positioned from the top of the viewport (e.g. video PiP).
 * Only reserves space when the surface sits in the lower half of the viewport, capped to the
 * surface height plus its dock keep-out so dragging it near the top does not pad out the page.
 */
export function floatingBottomSpace(
  layout: { y: number; height: number },
  viewportHeight: number,
  maxReserve?: number,
): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 0;
  if (layout.y + layout.height <= viewportHeight * 0.5) return 0;
  const fromBottom = Math.max(0, Math.round(viewportHeight - layout.y));
  return maxReserve !== undefined ? Math.min(fromBottom, Math.max(0, Math.round(maxReserve))) : fromBottom;
}

/** Keeps room at the bottom of every page for `ref`'s bar while `active`. */
export function useReserveBottomSpace(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  recalcKey?: number | string,
): void {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!active || !element) return;
    const key = Symbol("bottom-bar");
    const measure = () => reserveBottomSpace(key, restingSpace(element));
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      releaseBottomSpace(key);
    };
  }, [ref, active, recalcKey]);
}

/** Reserves an explicit pixel amount at the bottom of every page while `active`. */
export function useReserveBottomPixels(px: number, active: boolean): void {
  useLayoutEffect(() => {
    if (!active || px <= 0) return;
    const key = Symbol("bottom-floating");
    reserveBottomSpace(key, Math.round(px));
    return () => releaseBottomSpace(key);
  }, [px, active]);
}
