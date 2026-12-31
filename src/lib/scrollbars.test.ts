import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyScrollbars,
  clampNestedScrollbarWidth,
  clampScrollbarWidth,
  computeHalfSpeedScrollDelta,
  computeThumbMetrics,
  effectiveScrollbarStyle,
  resolveScrollbarStyle,
  SCROLLBAR_DRAG_SPEED,
  SCROLLBAR_NESTED_WIDTH_DEFAULT,
  SCROLLBAR_NESTED_WIDTH_MAX,
  SCROLLBAR_NESTED_WIDTH_MIN,
  SCROLLBAR_WIDTH_DEFAULT,
  SCROLLBAR_WIDTH_MAX,
  SCROLLBAR_WIDTH_MIN,
} from "./scrollbars";

describe("scrollbar helpers", () => {
  it("defaults to deviant-pink and clamps width to 24-64 with default 50", () => {
    expect(resolveScrollbarStyle(undefined)).toBe("deviant-pink");
    expect(resolveScrollbarStyle("bogus")).toBe("deviant-pink");
    expect(resolveScrollbarStyle("native")).toBe("native");
    expect(resolveScrollbarStyle("hidden")).toBe("hidden");

    expect(clampScrollbarWidth(undefined)).toBe(SCROLLBAR_WIDTH_DEFAULT);
    expect(clampScrollbarWidth(10)).toBe(SCROLLBAR_WIDTH_MIN);
    expect(clampScrollbarWidth(99)).toBe(SCROLLBAR_WIDTH_MAX);
    expect(clampScrollbarWidth("36")).toBe(36);
  });

  it("clamps nested width to 20-48 with default 30 (smaller than the main bar, still grabbable)", () => {
    expect(SCROLLBAR_NESTED_WIDTH_DEFAULT).toBeLessThan(SCROLLBAR_WIDTH_DEFAULT);
    expect(clampNestedScrollbarWidth(undefined)).toBe(SCROLLBAR_NESTED_WIDTH_DEFAULT);
    expect(clampNestedScrollbarWidth(8)).toBe(SCROLLBAR_NESTED_WIDTH_MIN);
    expect(clampNestedScrollbarWidth(90)).toBe(SCROLLBAR_NESTED_WIDTH_MAX);
    expect(clampNestedScrollbarWidth("30")).toBe(30);
    expect(clampNestedScrollbarWidth("bogus")).toBe(SCROLLBAR_NESTED_WIDTH_DEFAULT);
  });

  it("resolves effective style with the off switch", () => {
    expect(effectiveScrollbarStyle(true, "deviant-pink")).toBe("deviant-pink");
    expect(effectiveScrollbarStyle(true, "native")).toBe("native");
    expect(effectiveScrollbarStyle(false, "deviant-pink")).toBe("hidden");
    expect(effectiveScrollbarStyle(false, "native")).toBe("hidden");
  });

  it("computes finger-sized thumb metrics and half-speed drag deltas", () => {
    const metrics = computeThumbMetrics(500, 1200, 200, 200, 50);
    expect(metrics.scrollable).toBe(true);
    expect(metrics.maxScroll).toBe(1000);
    expect(metrics.percent).toBe(50);
    expect(metrics.thumbLength).toBe(50);
    expect(metrics.maxThumbTravel).toBe(150);
    expect(metrics.thumbOffset).toBe(75);

    expect(SCROLLBAR_DRAG_SPEED).toBe(0.5);
    const delta = computeHalfSpeedScrollDelta(150, 150, 1000);
    expect(delta).toBe(500);

    const notScrollable = computeThumbMetrics(0, 200, 200, 150, 50);
    expect(notScrollable.scrollable).toBe(false);
  });
});

describe("applyScrollbars", () => {
  afterEach(() => {
    applyScrollbars(document.documentElement, { style: "hidden", width: SCROLLBAR_WIDTH_DEFAULT });
    document.body.innerHTML = "";
  });

  it("sets data-scrollbars and --dd-scrollbar-width for deviant-pink, native, and hidden", () => {
    const root = document.documentElement;
    applyScrollbars(root, { style: "deviant-pink", width: 56 });
    expect(root.dataset.scrollbars).toBe("deviant-pink");
    expect(root.style.getPropertyValue("--dd-scrollbar-width")).toBe("56px");

    applyScrollbars(root, { style: "native", width: 32 });
    expect(root.dataset.scrollbars).toBe("native");
    expect(root.style.getPropertyValue("--dd-scrollbar-width")).toBe("32px");

    applyScrollbars(root, { style: "hidden", width: 50 });
    expect(root.hasAttribute("data-scrollbars")).toBe(false);
  });

  it("publishes --dd-scrollbar-nested-width alongside the main width, clamped to the nested range", () => {
    const root = document.documentElement;
    applyScrollbars(root, { style: "deviant-pink", width: 50, nestedWidth: 34 });
    expect(root.style.getPropertyValue("--dd-scrollbar-nested-width")).toBe("34px");

    applyScrollbars(root, { style: "deviant-pink", width: 50, nestedWidth: 90 });
    expect(root.style.getPropertyValue("--dd-scrollbar-nested-width")).toBe("48px");

    applyScrollbars(root, { style: "deviant-pink", width: 50 });
    expect(root.style.getPropertyValue("--dd-scrollbar-nested-width")).toBe("30px");
  });

  it("marks a wide bar only while bars show", () => {
    const root = document.documentElement;
    applyScrollbars(root, true, "wide");
    expect(root.dataset.scrollbarSize).toBe("wide");
    applyScrollbars(root, true, "thin");
    expect(root.hasAttribute("data-scrollbar-size")).toBe(false);
    applyScrollbars(root, false, "wide");
    expect(root.hasAttribute("data-scrollbar-size")).toBe(false);
  });

  it("rebuilds scrollers when only the size changes, and not when nothing changes", () => {
    applyScrollbars(document.documentElement, true, "thin");
    const look = vi.spyOn(window, "getComputedStyle");
    applyScrollbars(document.documentElement, true, "thin");
    expect(look).not.toHaveBeenCalled();
    applyScrollbars(document.documentElement, true, "wide");
    expect(look).toHaveBeenCalled();
    look.mockRestore();
  });

  it("rebuilds scrollers without losing their own overflow or position", () => {
    const list = document.createElement("div");
    list.style.overflowY = "auto";
    document.body.append(list);
    list.scrollTop = 0;
    applyScrollbars(document.documentElement, { style: "deviant-pink", width: 50 });
    expect(list.style.overflowY).toBe("auto");
    expect(list.scrollTop).toBe(0);
  });
});
