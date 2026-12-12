// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SplashIntro } from "./SplashIntro";
import {
  DDT_LEGACY_RED,
  getSplashFrames,
  getSplashSequenceDurationMs,
} from "../../lib/brand/ddtMark";
import { SETTINGS } from "../../lib/settings/schema";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SplashIntro", () => {
  let host: HTMLDivElement;
  let root: Root;
  let originalValues: Record<string, string>;

  beforeEach(() => {
    originalValues = { ...useAppSettingsStore.getState().values };
    useAppSettingsStore.setState({
      values: { ...originalValues, [SETTINGS.SAFE_MOTION_ENABLED]: "false" },
    });
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    useAppSettingsStore.setState({ values: originalValues });
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("plays the full intro sequence and reveals DDT + Dollhouse Deviants Tuned on final lock", async () => {
    vi.useFakeTimers();
    await act(async () => {
      root.render(React.createElement(SplashIntro));
    });

    const label = host.querySelector("[data-splash-lock-label]");
    expect(label?.textContent).toBe("Dollhouse Deviants Tuned");
    expect(label?.getAttribute("aria-hidden")).toBe("true");
    expect(host.innerHTML).toContain(DDT_LEGACY_RED);

    const frames = getSplashFrames();
    const seqMs = getSplashSequenceDurationMs(frames);
    let elapsed = 0;
    for (const frame of frames) {
      if (!("ms" in frame)) continue;
      await act(async () => {
        vi.advanceTimersByTime(frame.ms);
      });
      elapsed += frame.ms;
    }
    expect(elapsed).toBe(seqMs);

    expect(label?.getAttribute("aria-hidden")).toBe("false");
    expect(host.textContent).toContain("DDT");
    expect(host.textContent).toContain("Dollhouse Deviants Tuned");
    expect(host.innerHTML).not.toContain(DDT_LEGACY_RED);
  });

  it("skips flicker and shows final lock immediately under Safe Motion", async () => {
    useAppSettingsStore.setState({
      values: { ...originalValues, [SETTINGS.SAFE_MOTION_ENABLED]: "true" },
    });
    await act(async () => {
      root.render(React.createElement(SplashIntro));
    });

    const label = host.querySelector("[data-splash-lock-label]");
    expect(label?.getAttribute("aria-hidden")).toBe("false");
    expect(host.textContent).toContain("DDT");
    expect(host.textContent).toContain("Dollhouse Deviants Tuned");
    expect(host.innerHTML).not.toContain(DDT_LEGACY_RED);
  });

  it("skips flicker and shows final lock immediately under prefers-reduced-motion", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("prefers-reduced-motion: reduce"),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    await act(async () => {
      root.render(React.createElement(SplashIntro));
    });

    const label = host.querySelector("[data-splash-lock-label]");
    expect(label?.getAttribute("aria-hidden")).toBe("false");
    expect(host.textContent).toContain("DDT");
    expect(host.textContent).toContain("Dollhouse Deviants Tuned");
    expect(host.innerHTML).not.toContain(DDT_LEGACY_RED);
  });
});
