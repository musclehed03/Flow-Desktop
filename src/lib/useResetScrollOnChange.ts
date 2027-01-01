import { useLayoutEffect, type RefObject } from "react";

/**
 * Puts a scroller — and every scroller nested inside it — back at the top. The nested walk
 * mirrors the computed-overflow scan `rebuildScrollers` uses in scrollbars.ts: any element
 * the engine treats as a scroller is reset, everything else is left alone.
 */
export function resetScrollTree(root: HTMLElement | null): void {
  if (!root) return;
  root.scrollTop = 0;
  root.scrollLeft = 0;
  for (const element of root.querySelectorAll<HTMLElement>("*")) {
    const style = getComputedStyle(element);
    if (/auto|scroll/.test(style.overflowY)) element.scrollTop = 0;
    if (/auto|scroll/.test(style.overflowX)) element.scrollLeft = 0;
  }
}

/**
 * Resets `ref`'s scroll tree on mount and whenever `key` changes. For views that swap their
 * content under one persistent scroller — Settings categories, a page's filter or view
 * switch — so the incoming view opens at the top instead of wherever the previous view was
 * left scrolled. `skipRef` is read live at reset time, never subscribed: a flow that is
 * about to scroll somewhere deliberate (Settings search opening a row) raises it to opt out,
 * and lowering it again must not re-arm the reset and undo that scroll.
 */
export function useResetScrollOnChange(
  ref: RefObject<HTMLElement | null> | null,
  key: unknown,
  skipRef?: RefObject<boolean>,
): void {
  useLayoutEffect(() => {
    if (skipRef?.current) return;
    resetScrollTree(ref?.current ?? null);
    // skipRef is deliberately not a dependency — see above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, key]);
}
