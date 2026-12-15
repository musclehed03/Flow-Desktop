import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GraphicEq } from "../../../lib/audio/eq/limits";
import { band } from "../../../lib/audio/eq/models";
import { getString } from "../../../lib/i18n/index";
import { EqResponseGraph } from "./EqResponseGraph";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.replaceChildren();
});

describe("EqResponseGraph (31-band accessibility)", () => {
  it("renders 31 keyboard-focusable handles with tooltips and grayscale-safe grid/handle cues", async () => {
    const curve = GraphicEq.curveOf(GraphicEq.FREQUENCIES.map((_, i) => (i === 17 ? 4 : 0)));
    const onDrag = vi.fn();
    const onDragEnd = vi.fn();
    const onSelect = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () =>
      root.render(
        createElement(EqResponseGraph, {
          bands: curve.bands,
          handles: curve.bands.map((b) => ({ band: b, verticalOnly: true })),
          selected: 17,
          rangeDb: 18,
          onSelect,
          onDrag,
          onDragEnd,
          ariaLabel: getString("eq_graph_label"),
        }),
      ),
    );

    const handles = host.querySelectorAll<SVGCircleElement>('[role="slider"]');
    expect(handles).toHaveLength(31);
    expect(handles[17]!.getAttribute("tabindex")).toBe("0");
    expect(handles[17]!.dataset.tooltip).toContain("1k");
    expect(handles[17]!.dataset.tooltipDetail).toBe(getString("eq_graph_handle_detail"));
    expect(host.querySelector("[title]")).toBeNull();

    // Solid 0 dB line + dashed grid lines + explicit "0 dB" label for grayscale clarity.
    expect(host.querySelector(".eq-response-graph__zero")).not.toBeNull();
    expect(host.querySelector(".eq-response-graph__grid")?.getAttribute("stroke-dasharray")).toBe("4 3");
    expect(host.textContent).toContain("0 dB");

    // Keyboard: ArrowUp adjusts gain, ArrowRight moves to next band, 0 resets to 0 dB.
    await act(async () => {
      handles[17]!.focus();
      handles[17]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    expect(onDrag).toHaveBeenLastCalledWith(17, expect.objectContaining({ frequency: 1_000, gain: 4.5 }));
    expect(onDragEnd).toHaveBeenCalled();

    await act(async () => {
      handles[17]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledWith(18);

    await act(async () => {
      handles[17]!.dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true }));
    });
    expect(onDrag).toHaveBeenLastCalledWith(17, expect.objectContaining({ frequency: 1_000, gain: 0 }));

    await act(async () => root.unmount());
  });

  it("distinguishes disabled parametric handles with a dashed outline in grayscale", async () => {
    const bands = [band(500, 3, 1.41, "PEAK", true), band(2_000, -2, 1.41, "PEAK", false)];
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () =>
      root.render(
        createElement(EqResponseGraph, {
          bands,
          handles: bands.map((b) => ({ band: b, verticalOnly: false })),
          ariaLabel: getString("eq_graph_label"),
        }),
      ),
    );

    const handles = host.querySelectorAll<SVGCircleElement>('[role="slider"]');
    expect(handles[0]!.dataset.eqEnabled).toBe("true");
    expect(handles[0]!.getAttribute("stroke-dasharray")).toBeNull();
    expect(handles[1]!.dataset.eqEnabled).toBe("false");
    expect(handles[1]!.getAttribute("stroke-dasharray")).toBe("2 2");

    await act(async () => root.unmount());
  });
});
