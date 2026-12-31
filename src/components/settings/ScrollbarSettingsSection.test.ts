import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import "../../lib/i18n";
import { SETTINGS } from "../../lib/settings/schema";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { ScrollbarSettingsSection } from "./ScrollbarSettingsSection";

const originalValues = useAppSettingsStore.getState().values;
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  useAppSettingsStore.setState({ values: originalValues });
  document.body.innerHTML = "";
});

describe("ScrollbarSettingsSection", () => {
  it("defaults to Deviant Pink at 50px with live preview bars, arrows, and readout", async () => {
    useAppSettingsStore.setState({
      values: {
        ...originalValues,
        [SETTINGS.SHOW_SCROLLBARS]: "true",
        [SETTINGS.SCROLLBAR_STYLE]: "deviant-pink",
        [SETTINGS.SCROLLBAR_WIDTH]: "50",
      },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => root.render(createElement(ScrollbarSettingsSection)));

    const deviantBtn = host.querySelector<HTMLButtonElement>('[data-scrollbar-style-option="deviant-pink"]');
    const slider = host.querySelector<HTMLInputElement>("#scrollbar-width-slider");
    const readout = host.querySelector<HTMLElement>('[data-scrollbar-preview-readout="true"]');
    const vRail = host.querySelector<HTMLElement>('[data-deviant-scrollbar="vertical"]');
    const hRail = host.querySelector<HTMLElement>('[data-deviant-scrollbar="horizontal"]');

    expect(deviantBtn?.getAttribute("aria-pressed")).toBe("true");
    expect(slider?.min).toBe("24");
    expect(slider?.max).toBe("64");
    expect(slider?.value).toBe("50");
    expect(readout?.textContent).toContain("Deviant Pink");
    expect(readout?.textContent).toContain("50 px");
    expect(readout?.textContent).toContain("0.5× drag");
    expect(vRail?.style.width).toBe("50px");
    expect(hRail?.style.height).toBe("50px");

    await act(async () => root.unmount());
  });

  it("offers a nested-width slider (20-48, default 30) driving a live sub-menu preview rail", async () => {
    useAppSettingsStore.setState({
      values: {
        ...originalValues,
        [SETTINGS.SHOW_SCROLLBARS]: "true",
        [SETTINGS.SCROLLBAR_STYLE]: "deviant-pink",
        [SETTINGS.SCROLLBAR_WIDTH]: "50",
        [SETTINGS.SCROLLBAR_NESTED_WIDTH]: "30",
      },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => root.render(createElement(ScrollbarSettingsSection)));

    const slider = host.querySelector<HTMLInputElement>("#scrollbar-nested-width-slider");
    expect(slider?.min).toBe("20");
    expect(slider?.max).toBe("48");
    expect(slider?.value).toBe("30");
    expect(host.querySelector<HTMLElement>('[data-scrollbar-nested-width-readout="true"]')?.textContent).toContain("30 px");

    const nestedRail = () =>
      host.querySelector<HTMLElement>('[data-scrollbar-nested-preview="true"] [data-deviant-scrollbar="vertical"]');
    expect(nestedRail()?.style.width).toBe("30px");

    // Dragging the nested slider re-sizes the sub-menu preview rail in place and persists,
    // while the main preview rail keeps the main width.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(slider, "40");
      slider?.dispatchEvent(new Event("input", { bubbles: true }));
      slider?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(useAppSettingsStore.getState().values[SETTINGS.SCROLLBAR_NESTED_WIDTH]).toBe("40");
    expect(nestedRail()?.style.width).toBe("40px");
    expect(host.querySelector<HTMLElement>('[data-scrollbar-nested-width-readout="true"]')?.textContent).toContain("40 px");
    expect(host.querySelector<HTMLElement>('[data-deviant-scrollbar="vertical"]')?.style.width).toBe("50px");

    await act(async () => root.unmount());
  });

  it("updates live preview and persisted settings instantly on style, width, and off-switch changes", async () => {
    useAppSettingsStore.setState({
      values: {
        ...originalValues,
        [SETTINGS.SHOW_SCROLLBARS]: "true",
        [SETTINGS.SCROLLBAR_STYLE]: "deviant-pink",
        [SETTINGS.SCROLLBAR_WIDTH]: "50",
      },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => root.render(createElement(ScrollbarSettingsSection)));

    // Change width slider to 62
    const slider = host.querySelector<HTMLInputElement>("#scrollbar-width-slider")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(slider, "62");
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      slider.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(useAppSettingsStore.getState().values[SETTINGS.SCROLLBAR_WIDTH]).toBe("62");
    expect(host.querySelector<HTMLElement>('[data-deviant-scrollbar="vertical"]')?.style.width).toBe("62px");
    expect(host.querySelector<HTMLElement>('[data-scrollbar-preview-readout="true"]')?.textContent).toContain("62 px");

    // Switch to native
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-scrollbar-style-option="native"]')?.click();
    });
    expect(useAppSettingsStore.getState().values[SETTINGS.SCROLLBAR_STYLE]).toBe("native");
    expect(host.querySelector('[data-deviant-scrollbar="vertical"]')).toBeNull();
    expect(host.querySelector<HTMLElement>('[data-scrollbar-preview-readout="true"]')?.textContent).toContain("Native");

    // Toggle off switch off -> hidden, then back on -> restores native
    const offSwitch = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await act(async () => offSwitch.click());
    expect(useAppSettingsStore.getState().values[SETTINGS.SHOW_SCROLLBARS]).toBe("false");
    expect(host.querySelector<HTMLElement>('[data-scrollbar-preview-readout="true"]')?.textContent).toContain("Hidden");

    await act(async () => offSwitch.click());
    expect(useAppSettingsStore.getState().values[SETTINGS.SHOW_SCROLLBARS]).toBe("true");
    expect(host.querySelector<HTMLElement>('[data-scrollbar-preview-readout="true"]')?.textContent).toContain("Native");

    await act(async () => root.unmount());
  });
});
