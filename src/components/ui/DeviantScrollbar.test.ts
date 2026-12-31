import { act, createElement, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../lib/i18n";
import { SETTINGS } from "../../lib/settings/schema";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { DeviantScrollbar } from "./DeviantScrollbar";
import { GlobalTooltip } from "./GlobalTooltip";

const originalValues = useAppSettingsStore.getState().values;
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeScrollableElement(opts: {
  clientHeight?: number;
  scrollHeight?: number;
  clientWidth?: number;
  scrollWidth?: number;
} = {}): HTMLDivElement {
  const el = document.createElement("div");
  Object.defineProperties(el, {
    clientHeight: { configurable: true, value: opts.clientHeight ?? 200 },
    scrollHeight: { configurable: true, value: opts.scrollHeight ?? 1200 },
    clientWidth: { configurable: true, value: opts.clientWidth ?? 300 },
    scrollWidth: { configurable: true, value: opts.scrollWidth ?? 900 },
  });
  el.scrollTop = 0;
  el.scrollLeft = 0;
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  useAppSettingsStore.setState({ values: originalValues });
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("DeviantScrollbar", () => {
  it("renders finger-sized arrows, thumb with grip, and reserved gutter width", async () => {
    const target = makeScrollableElement();
    const targetRef: RefObject<HTMLElement | null> = { current: target };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(createElement(DeviantScrollbar, { targetRef, orientation: "vertical", styleOverride: "deviant-pink", widthOverride: 54 }));
    });

    const rail = host.querySelector<HTMLElement>('[data-deviant-scrollbar="vertical"]');
    const upArrow = host.querySelector<HTMLButtonElement>('[data-scrollbar-arrow="up"]');
    const downArrow = host.querySelector<HTMLButtonElement>('[data-scrollbar-arrow="down"]');
    const thumb = host.querySelector<HTMLElement>('[data-scrollbar-thumb="vertical"]');

    expect(rail?.style.width).toBe("54px");
    expect(upArrow?.style.width).toBe("54px");
    expect(downArrow?.style.height).toBe("54px");
    expect(thumb?.getAttribute("role")).toBe("scrollbar");
    expect(thumb?.querySelectorAll(".dd-scrollbar__grip-line").length).toBe(3);

    await act(async () => root.unmount());
  });

  it("sizes a nested rail from the nested-width setting, not the main width", async () => {
    useAppSettingsStore.setState({
      values: {
        ...originalValues,
        [SETTINGS.SHOW_SCROLLBARS]: "true",
        [SETTINGS.SCROLLBAR_STYLE]: "deviant-pink",
        [SETTINGS.SCROLLBAR_WIDTH]: "50",
        [SETTINGS.SCROLLBAR_NESTED_WIDTH]: "34",
      },
    });
    const target = makeScrollableElement();
    const targetRef: RefObject<HTMLElement | null> = { current: target };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(createElement(DeviantScrollbar, { targetRef, orientation: "vertical", size: "nested" }));
    });

    const rail = host.querySelector<HTMLElement>('[data-deviant-scrollbar="vertical"]');
    expect(rail?.style.width).toBe("34px");
    const upArrow = host.querySelector<HTMLButtonElement>('[data-scrollbar-arrow="up"]');
    expect(upArrow?.style.width).toBe("34px");

    await act(async () => root.unmount());
  });

  it("drags thumb at half speed (0.5x)", async () => {
    const target = makeScrollableElement({ clientHeight: 300, scrollHeight: 1300 });
    const targetRef: RefObject<HTMLElement | null> = { current: target };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(createElement(DeviantScrollbar, { targetRef, orientation: "vertical", styleOverride: "deviant-pink", widthOverride: 50 }));
    });

    // clientHeight=300, barWidth=50 -> fallback trackLength = 300 - 100 = 200; minThumb = 50 -> maxThumbTravel = 150; maxScroll = 1000
    const thumb = host.querySelector<HTMLElement>('[data-scrollbar-thumb="vertical"]')!;
    expect(thumb).not.toBeNull();

    await act(async () => {
      thumb.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientY: 100 }));
      thumb.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, button: 0, pointerId: 1, clientY: 250 }));
      thumb.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, clientY: 250 }));
    });

    // Moving 150px (full track travel) moves scroll by 50% of maxScroll = 500px (half-speed drag)
    expect(Math.round(target.scrollTop)).toBe(500);

    await act(async () => root.unmount());
  });

  it("steps with arrows and respects Safe Motion scroll behavior", async () => {
    const target = makeScrollableElement({ clientHeight: 400, scrollHeight: 1600 });
    const scrollBySpy = vi.fn(({ top }: ScrollToOptions) => {
      target.scrollTop = Math.max(0, target.scrollTop + (top ?? 0));
    });
    target.scrollBy = scrollBySpy as unknown as typeof target.scrollBy;

    const targetRef: RefObject<HTMLElement | null> = { current: target };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    useAppSettingsStore.setState({ values: { ...originalValues, [SETTINGS.SAFE_MOTION_ENABLED]: "true" } });
    await act(async () => {
      root.render(createElement(DeviantScrollbar, { targetRef, orientation: "vertical", styleOverride: "deviant-pink", widthOverride: 50 }));
    });

    const downArrow = host.querySelector<HTMLButtonElement>('[data-scrollbar-arrow="down"]')!;
    await act(async () => downArrow.click());
    expect(scrollBySpy).toHaveBeenLastCalledWith({ top: 100, behavior: "auto" });

    await act(async () => {
      useAppSettingsStore.setState({ values: { ...originalValues, [SETTINGS.SAFE_MOTION_ENABLED]: "false" } });
    });
    await act(async () => downArrow.click());
    expect(scrollBySpy).toHaveBeenLastCalledWith({ top: 100, behavior: "smooth" });

    await act(async () => root.unmount());
  });

  it("shows fast tooltips on arrows/thumb and respects tooltips-off", async () => {
    vi.useFakeTimers();
    const target = makeScrollableElement();
    const targetRef: RefObject<HTMLElement | null> = { current: target };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    useAppSettingsStore.setState({ values: { ...originalValues, [SETTINGS.TOOLTIPS_ENABLED]: "true" } });
    await act(async () => {
      root.render(createElement("div", null,
        createElement(GlobalTooltip),
        createElement(DeviantScrollbar, { targetRef, orientation: "vertical", styleOverride: "deviant-pink", widthOverride: 50 }),
      ));
    });

    const downArrow = host.querySelector<HTMLButtonElement>('[data-scrollbar-arrow="down"]')!;
    await act(async () => {
      downArrow.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    await act(async () => vi.advanceTimersByTime(450));
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Scroll down");

    // Turning tooltips off suppresses them completely
    await act(async () => {
      useAppSettingsStore.setState({ values: { ...originalValues, [SETTINGS.TOOLTIPS_ENABLED]: "false" } });
    });
    await act(async () => {
      downArrow.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
      downArrow.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
      vi.advanceTimersByTime(1000);
    });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();

    await act(async () => root.unmount());
  });

  it("renders nothing in native or hidden mode", async () => {
    const target = makeScrollableElement();
    const targetRef: RefObject<HTMLElement | null> = { current: target };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(createElement(DeviantScrollbar, { targetRef, orientation: "vertical", styleOverride: "native" }));
    });
    expect(host.querySelector("[data-deviant-scrollbar]")).toBeNull();

    await act(async () => {
      root.render(createElement(DeviantScrollbar, { targetRef, orientation: "vertical", styleOverride: "hidden" }));
    });
    expect(host.querySelector("[data-deviant-scrollbar]")).toBeNull();

    await act(async () => root.unmount());
  });
});
