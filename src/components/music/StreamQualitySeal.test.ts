import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { DEVIANT_AUDIO_ENGINE_CREDIT } from "../../lib/audio/streamQualitySeal";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";
import { tooltipTextFor } from "../ui/GlobalTooltip";
import { MusicStreamQualitySeal, StreamQualitySeal } from "./StreamQualitySeal";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const musicOriginal = useMusicPlayerStore.getState();

afterEach(() => {
  useMusicPlayerStore.setState(musicOriginal);
  document.body.replaceChildren();
});

describe("StreamQualitySeal", () => {
  it("renders minty cyan seal with NO engine credit, grayscale-safe aria-label, and fast tooltip", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        createElement(StreamQualitySeal, {
          trackId: "yt-1",
          signal: { mimeType: 'audio/webm; codecs="opus"', bitrate: 160_000, sampleRate: 48_000, lossySource: true },
          variant: "legible",
        }),
      );
    });

    const seal = host.querySelector<HTMLElement>("[data-quality-tier]");
    expect(seal).not.toBeNull();
    expect(seal?.dataset.qualityTier).toBe("standard");
    expect(seal?.getAttribute("tabindex")).toBe("0");
    expect(seal?.getAttribute("aria-label")).toContain("Standard Stream");
    expect(seal?.getAttribute("aria-label")).toContain("Lossy source");
    expect(seal?.getAttribute("aria-label")).not.toContain(DEVIANT_AUDIO_ENGINE_CREDIT);
    expect(seal?.textContent).not.toContain(DEVIANT_AUDIO_ENGINE_CREDIT);
    expect(tooltipTextFor(seal!)).toContain("Standard Stream");
    expect(seal?.querySelector("svg")).not.toBeNull();

    await act(async () => root.unmount());
  });

  it("renders metallic gold bit-perfect seal with engine credit and actual resolution/bitrate", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        createElement(StreamQualitySeal, {
          trackId: "local_0123456789abcdef",
          signal: {
            mimeType: "audio/flac",
            bitrate: 1_411_000,
            sampleRate: 96_000,
            bitDepth: 24,
            bitPerfect: true,
            lossySource: false,
          },
          variant: "legible",
        }),
      );
    });

    const seal = host.querySelector<HTMLElement>("[data-quality-tier]");
    expect(seal?.dataset.qualityTier).toBe("bit_perfect");
    expect(seal?.textContent).toContain("Bit-Perfect");
    expect(seal?.textContent).toContain("24-bit · 96 kHz · 1411 kbps");
    expect(seal?.textContent).toContain(DEVIANT_AUDIO_ENGINE_CREDIT);

    await act(async () => root.unmount());
  });

  it("renders tiny variant as seal-only (no sub-8px text) while keeping grayscale-safe tooltip and aria-label", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        createElement(StreamQualitySeal, {
          trackId: "yt-2",
          signal: { mimeType: "audio/mpeg", bitrate: 320_000, lossySource: true },
          variant: "tiny",
        }),
      );
    });

    const seal = host.querySelector<HTMLElement>("[data-quality-tier]");
    expect(seal?.dataset.qualityTier).toBe("higher_mid");
    expect(seal?.textContent?.trim()).toBe("");
    expect(seal?.getAttribute("aria-label")).toContain("High-Bitrate Stream");
    expect(tooltipTextFor(seal!)).toContain("High-Bitrate Stream");

    await act(async () => root.unmount());
  });

  it("steps down live on quality drop, blocks mid-track upgrade, and upgrades on next track", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        createElement(StreamQualitySeal, {
          trackId: "track-1",
          signal: { bitrate: 440_000, lossySource: true },
          variant: "legible",
        }),
      );
    });
    expect(host.querySelector<HTMLElement>("[data-quality-tier]")?.dataset.qualityTier).toBe("top_lossy");

    await act(async () => {
      root.render(
        createElement(StreamQualitySeal, {
          trackId: "track-1",
          signal: { bitrate: 128_000, lossySource: true },
          variant: "legible",
        }),
      );
    });
    const stepped = host.querySelector<HTMLElement>("[data-quality-tier]");
    expect(stepped?.dataset.qualityTier).toBe("standard");
    expect(stepped?.dataset.qualitySteppedDown).toBe("true");

    // Same track recovers to 440 kbps -> must stay stepped down
    await act(async () => {
      root.render(
        createElement(StreamQualitySeal, {
          trackId: "track-1",
          signal: { bitrate: 440_000, lossySource: true },
          variant: "legible",
        }),
      );
    });
    expect(host.querySelector<HTMLElement>("[data-quality-tier]")?.dataset.qualityTier).toBe("standard");

    // Next track -> upgrade allowed
    await act(async () => {
      root.render(
        createElement(StreamQualitySeal, {
          trackId: "track-2",
          signal: { bitrate: 440_000, lossySource: true },
          variant: "legible",
        }),
      );
    });
    const upgraded = host.querySelector<HTMLElement>("[data-quality-tier]");
    expect(upgraded?.dataset.qualityTier).toBe("top_lossy");
    expect(upgraded?.dataset.qualitySteppedDown).toBe("false");

    await act(async () => root.unmount());
  });

  it("MusicStreamQualitySeal reads actual store streamFormat and omits engine credit for YouTube Opus", async () => {
    useMusicPlayerStore.setState({
      currentTrack: { id: "abc123", videoId: "abc123", title: "Test Song", artists: [] } as never,
      streamFormat: { mimeType: 'audio/webm; codecs="opus"', bitrate: 160_000, sampleRate: 48_000 },
    });

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(createElement(MusicStreamQualitySeal, { variant: "legible" }));
    });

    const seal = host.querySelector<HTMLElement>("[data-quality-tier]");
    expect(seal?.dataset.qualityTier).toBe("standard");
    expect(seal?.getAttribute("aria-label")).toContain("Lossy source");
    expect(seal?.textContent).not.toContain(DEVIANT_AUDIO_ENGINE_CREDIT);

    await act(async () => root.unmount());
  });
});
