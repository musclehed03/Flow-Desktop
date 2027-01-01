import { act, createElement, useRef, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resetScrollTree, useResetScrollOnChange } from "./useResetScrollOnChange";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("resetScrollTree", () => {
  it("puts the scroller and every scroller nested inside it back at the top", () => {
    const nested = document.createElement("div");
    nested.style.overflowY = "auto";
    const plain = document.createElement("div");
    const scroller = document.createElement("div");
    scroller.append(nested, plain);
    // Attached, as in the app: computed overflow is what marks a nested scroller.
    document.body.append(scroller);
    scroller.scrollTop = 300;
    scroller.scrollLeft = 40;
    nested.scrollTop = 120;
    plain.scrollTop = 55;

    resetScrollTree(scroller);

    expect(scroller.scrollTop).toBe(0);
    expect(scroller.scrollLeft).toBe(0);
    expect(nested.scrollTop).toBe(0);
    // Not a scroller: left exactly where it was.
    expect(plain.scrollTop).toBe(55);
  });

  it("does nothing without an element", () => {
    expect(() => resetScrollTree(null)).not.toThrow();
  });
});

function Probe({ viewKey, skipRef }: { viewKey: string; skipRef?: RefObject<boolean> }) {
  const ref = useRef<HTMLDivElement>(null);
  useResetScrollOnChange(ref, viewKey, skipRef);
  return createElement("div", { ref, "data-probe": true });
}

describe("useResetScrollOnChange", () => {
  it("lands at the top on mount, even if the scroller arrives scrolled", () => {
    // The ref callback runs before layout effects, so it can hand the hook a scroller
    // that is already partway down — the state a persistent pane is in when a view opens.
    const preset = (el: HTMLDivElement | null) => {
      if (el) el.scrollTop = 200;
    };
    function MountProbe() {
      const ref = useRef<HTMLDivElement>(null);
      useResetScrollOnChange(ref, "only");
      return createElement("div", {
        ref: (el: HTMLDivElement | null) => {
          ref.current = el;
          preset(el);
        },
        "data-probe": true,
      });
    }
    act(() => {
      root.render(createElement(MountProbe));
    });
    expect(host.querySelector<HTMLElement>("[data-probe]")?.scrollTop).toBe(0);
  });

  it("resets when the key changes", () => {
    act(() => {
      root.render(createElement(Probe, { viewKey: "a" }));
    });
    const probe = host.querySelector<HTMLElement>("[data-probe]")!;
    probe.scrollTop = 260;

    act(() => {
      root.render(createElement(Probe, { viewKey: "b" }));
    });
    expect(probe.scrollTop).toBe(0);
  });

  it("leaves the scroll alone while the skip ref is raised, and lowering it does not re-arm the reset", () => {
    const skipRef: RefObject<boolean> = { current: true };
    act(() => {
      root.render(createElement(Probe, { viewKey: "a", skipRef }));
    });
    const probe = host.querySelector<HTMLElement>("[data-probe]")!;
    probe.scrollTop = 180;

    // The key changes while a deliberate scroll is being set up: no reset.
    act(() => {
      root.render(createElement(Probe, { viewKey: "b", skipRef }));
    });
    expect(probe.scrollTop).toBe(180);

    // The deliberate scroll finishes and lowers the flag: still no reset after the fact.
    skipRef.current = false;
    act(() => {
      root.render(createElement(Probe, { viewKey: "b", skipRef }));
    });
    expect(probe.scrollTop).toBe(180);
  });
});
