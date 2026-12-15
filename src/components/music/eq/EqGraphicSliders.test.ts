import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GraphicEq } from "../../../lib/audio/eq/limits";
import { getString } from "../../../lib/i18n/index";
import { SETTINGS } from "../../../lib/settings/schema";
import { useAppSettingsStore } from "../../../store/useAppSettingsStore";
import { EqGraphicSliders } from "./EqGraphicSliders";

vi.mock("../../../lib/api/db", () => ({
  getSetting: vi.fn(async () => null),
  setSetting: vi.fn(async () => undefined),
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const originalSettings = useAppSettingsStore.getState().values;
const setMode = (mode: string) =>
  useAppSettingsStore.setState({ values: { ...originalSettings, [SETTINGS.EQ_INPUT_MODE]: mode } });

beforeEach(() => {
  setMode("slider");
});

afterEach(() => {
  useAppSettingsStore.setState({ values: originalSettings });
  document.body.replaceChildren();
});

async function renderSliders(props: Partial<Parameters<typeof EqGraphicSliders>[0]> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  const onSelect = vi.fn();
  const gains = GraphicEq.FREQUENCIES.map((_, i) => (i === 0 ? 3 : i === 5 ? -2.5 : 0));
  const bands = GraphicEq.curveOf(gains).bands;
  await act(async () =>
    root.render(
      createElement(EqGraphicSliders, {
        bands,
        selected: 0,
        onSelect,
        onChange,
        ...props,
      }),
    ),
  );
  return { host, root, onChange, onSelect, bands };
}

describe("EqGraphicSliders (31-band)", () => {
  it("renders all 31 ISO 1/3-octave bands with fast tooltip metadata and no native title attributes", async () => {
    const { host, root } = await renderSliders();
    const cells = host.querySelectorAll<HTMLElement>(".eq-graphic-band");
    expect(cells).toHaveLength(31);
    expect(host.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe(getString("eq_graphic_group_label"));
    expect(cells[0]!.textContent).toContain("20");
    expect(cells[2]!.textContent).toContain("31.5");
    expect(cells[17]!.textContent).toContain("1k");
    expect(cells[30]!.textContent).toContain("20k");
    // Fast custom tooltips via data-tooltip-detail, never native title.
    expect(cells[0]!.dataset.tooltipDetail).toBe(getString("eq_graphic_band_detail"));
    expect(host.querySelector("[title]")).toBeNull();
    await act(async () => root.unmount());
  });

  it("exposes grayscale-safe non-color state attributes and explicit signed dB readouts", async () => {
    const { host, root } = await renderSliders();
    const cells = host.querySelectorAll<HTMLElement>(".eq-graphic-band");
    expect(cells[0]!.dataset.eqActive).toBe("true");
    expect(cells[0]!.dataset.eqDirection).toBe("boost");
    expect(cells[0]!.dataset.eqSelected).toBe("true");
    expect(cells[0]!.textContent).toContain("+3");

    expect(cells[5]!.dataset.eqActive).toBe("true");
    expect(cells[5]!.dataset.eqDirection).toBe("cut");
    expect(cells[5]!.textContent).toContain("-2.5");

    expect(cells[10]!.dataset.eqActive).toBe("false");
    expect(cells[10]!.dataset.eqDirection).toBe("flat");
    await act(async () => root.unmount());
  });

  it("supports keyboard navigation across bands, PageUp/PageDown stepping, Home/End, and 0 reset", async () => {
    const { host, root, onChange, onSelect } = await renderSliders();
    const sliders = host.querySelectorAll<HTMLInputElement>('input[type="range"]');
    expect(sliders).toHaveLength(31);

    await act(async () => {
      sliders[0]!.focus();
      sliders[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(document.activeElement).toBe(sliders[1]);
    expect(onSelect).toHaveBeenCalledWith(1);

    await act(async () => {
      sliders[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(document.activeElement).toBe(sliders[30]);
    expect(onSelect).toHaveBeenCalledWith(30);

    await act(async () => {
      sliders[0]!.focus();
      sliders[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(0, 6);

    await act(async () => {
      sliders[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(0, 0);

    await act(async () => root.unmount());
  });

  it("supports ArrowUp/ArrowDown gain stepping in text mode without hijacking digit typing", async () => {
    setMode("text");
    const { host, root, onChange } = await renderSliders();
    const inputs = host.querySelectorAll<HTMLInputElement>('input[type="text"]');
    expect(inputs).toHaveLength(31);

    await act(async () => {
      inputs[0]!.focus();
      inputs[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(0, 3.5);

    onChange.mockClear();
    // Typing "0" inside text input must NOT trigger the slider-mode instant reset.
    await act(async () => {
      inputs[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true }));
    });
    expect(onChange).not.toHaveBeenCalled();

    await act(async () => root.unmount());
  });
});
