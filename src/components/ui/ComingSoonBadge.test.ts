// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ComingSoonBadge } from "./ComingSoonBadge";
import { tooltipTextFor } from "./GlobalTooltip";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ComingSoonBadge", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("renders grayscale-safe label, pink pinstripe border token, and fast tooltip attributes", async () => {
    await act(async () => {
      root.render(React.createElement(ComingSoonBadge));
    });

    const badge = host.querySelector<HTMLElement>("[data-coming-soon-badge]");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("Coming soon");
    expect(badge?.getAttribute("role")).toBe("note");
    expect(badge?.getAttribute("tabindex")).toBe("0");
    expect(badge?.getAttribute("title")).toBeNull();
    expect(badge?.className).toContain("--dd-pink");
    expect(badge?.className).toContain("border");
    expect(badge?.className).toContain("text-on-surface");
    expect(badge?.dataset.tooltip).toBe("Coming soon — not available yet");
    expect(tooltipTextFor(badge!)).toBe("Coming soon — not available yet");
  });

  it("supports custom label, tooltip, tooltipDetail, and className", async () => {
    await act(async () => {
      root.render(
        React.createElement(ComingSoonBadge, {
          label: "Soon",
          tooltip: "Cast support is in progress",
          tooltipDetail: "Planned for a later beta",
          className: "ms-2",
        }),
      );
    });

    const badge = host.querySelector<HTMLElement>("[data-coming-soon-badge]");
    expect(badge?.textContent).toBe("Soon");
    expect(badge?.dataset.tooltip).toBe("Cast support is in progress");
    expect(badge?.dataset.tooltipDetail).toBe("Planned for a later beta");
    expect(badge?.className).toContain("ms-2");
    expect(tooltipTextFor(badge!)).toBe("Cast support is in progress");
  });
});
