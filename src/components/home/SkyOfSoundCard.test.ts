// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SKY_OF_SOUND_URL, SkyOfSoundDiscoverShelf } from "./SkyOfSoundCard";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { SETTINGS } from "../../lib/settings/schema";

const openExternalOrOfferCopy = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("../../lib/openExternal", () => ({ openExternalOrOfferCopy }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SkyOfSoundDiscoverShelf", () => {
  beforeEach(() => {
    openExternalOrOfferCopy.mockClear();
    useAppSettingsStore.setState((state) => ({
      values: { ...state.values, [SETTINGS.HOME_SKY_OF_SOUND_ENABLED]: "true" },
    }));
  });

  it("includes the Sky of Sound card when enabled and renders title, subtitle, credit, and inline star map", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);

    await act(async () => {
      root.render(createElement(SkyOfSoundDiscoverShelf));
    });

    const button = host.querySelector("button");
    expect(button).not.toBeNull();
    expect(host.textContent).toContain("Sky of Sound");
    expect(host.textContent).toContain(
      "A star map of 6,291 music genres. Fly through them, hear where they overlap.",
    );
    expect(host.textContent).toContain(
      "Built by @skyofsound · Genre data: Every Noise at Once by Glenn McDonald",
    );

    // Inline SVG art only; no external image fetches or native title attribute.
    expect(host.querySelector("img")).toBeNull();
    const svg = host.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("aria-label")).toBeTruthy();
    expect(button?.getAttribute("title")).toBeNull();
    expect(button?.getAttribute("data-tooltip-detail")).toBe(
      "Explore 6,291 genres as a 3D star map. Opens skyofsound.com in your browser.",
    );

    await act(async () => {
      button?.click();
    });
    expect(openExternalOrOfferCopy).toHaveBeenCalledTimes(1);
    expect(openExternalOrOfferCopy).toHaveBeenCalledWith(SKY_OF_SOUND_URL);

    await act(async () => root.unmount());
  });

  it("omits the card when the setting is turned off", async () => {
    useAppSettingsStore.setState((state) => ({
      values: { ...state.values, [SETTINGS.HOME_SKY_OF_SOUND_ENABLED]: "false" },
    }));

    const host = document.createElement("div");
    const root = createRoot(host);

    await act(async () => {
      root.render(createElement(SkyOfSoundDiscoverShelf));
    });

    expect(host.innerHTML).toBe("");
    expect(host.querySelector("button")).toBeNull();

    await act(async () => root.unmount());
  });
});
