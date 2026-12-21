import { describe, expect, it } from "vitest";
import {
  DEVIANT_AUDIO_ENGINE_CREDIT,
  EMPTY_QUALITY_SEAL_TRACKER,
  QUALITY_SEAL_SPECS,
  buildQualitySealCopy,
  classifyStreamQualityTier,
  formatStreamMetrics,
  stepQualitySealTracker,
} from "./streamQualitySeal";

describe("streamQualitySeal tier mapping", () => {
  it("maps standard lossy / Bluetooth baseline bitrates to minty cyan with NO engine credit", () => {
    expect(classifyStreamQualityTier({ mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, lossySource: true })).toBe("standard");
    expect(classifyStreamQualityTier({ mimeType: 'audio/webm; codecs="opus"', bitrate: 160_000, lossySource: true })).toBe("standard");
    expect(classifyStreamQualityTier({ mimeType: "audio/mpeg", bitrate: null, lossySource: true })).toBe("standard");

    expect(QUALITY_SEAL_SPECS.standard.engineCredit).toBe(false);
    const copy = buildQualitySealCopy("standard", { mimeType: 'audio/webm; codecs="opus"', bitrate: 160_000, lossySource: true });
    expect(copy.credit).toBeNull();
    expect(copy.ariaLabel).not.toContain(DEVIANT_AUDIO_ENGINE_CREDIT);
    expect(copy.tooltipDetail).not.toContain(DEVIANT_AUDIO_ENGINE_CREDIT);
    expect(copy.tooltipDetail).toContain("Lossy source");
  });

  it("maps ~220 kbps to blue (mid), ~320 kbps to pink (higher_mid), ~440 kbps to amber (top_lossy)", () => {
    expect(classifyStreamQualityTier({ mimeType: "audio/mpeg", bitrate: 220_000, lossySource: true })).toBe("mid");
    expect(classifyStreamQualityTier({ mimeType: "audio/mpeg", bitrate: 320_000, lossySource: true })).toBe("higher_mid");
    expect(classifyStreamQualityTier({ mimeType: "audio/mp4", bitrate: 440_000, lossySource: true })).toBe("top_lossy");

    expect(QUALITY_SEAL_SPECS.mid.engineCredit).toBe(false);
    expect(QUALITY_SEAL_SPECS.higher_mid.engineCredit).toBe(false);
    expect(QUALITY_SEAL_SPECS.top_lossy.engineCredit).toBe(false);
  });

  it("maps lossless / high-res streams to hires with Deviant Audio Engine credit", () => {
    expect(classifyStreamQualityTier({ mimeType: "audio/flac", bitrate: 980_000, sampleRate: 44_100, lossySource: false })).toBe("hires");
    expect(classifyStreamQualityTier({ mimeType: "audio/wav", bitrate: null, sampleRate: 96_000, lossySource: false })).toBe("hires");
    expect(QUALITY_SEAL_SPECS.hires.engineCredit).toBe(true);

    const copy = buildQualitySealCopy("hires", { mimeType: "audio/flac", bitrate: 980_000, sampleRate: 44_100, lossySource: false });
    expect(copy.credit).toBe(DEVIANT_AUDIO_ENGINE_CREDIT);
    expect(copy.ariaLabel).toContain(DEVIANT_AUDIO_ENGINE_CREDIT);
  });

  it("maps proven bit-perfect lossless streams to metallic gold with credit and actual resolution/bitrate", () => {
    const signal = {
      mimeType: "audio/flac",
      bitrate: 1_411_000,
      sampleRate: 96_000,
      bitDepth: 24,
      bitPerfect: true,
      lossySource: false,
    };
    expect(classifyStreamQualityTier(signal)).toBe("bit_perfect");
    expect(QUALITY_SEAL_SPECS.bit_perfect.engineCredit).toBe(true);

    const copy = buildQualitySealCopy("bit_perfect", signal);
    expect(copy.credit).toBe(DEVIANT_AUDIO_ENGINE_CREDIT);
    expect(copy.metrics).toBe("24-bit · 96 kHz · 1411 kbps");
    expect(copy.ariaLabel).toContain("Bit-Perfect");
    expect(copy.ariaLabel).toContain("24-bit · 96 kHz · 1411 kbps");
    expect(copy.ariaLabel).toContain(DEVIANT_AUDIO_ENGINE_CREDIT);
  });

  it("never promotes a lossy YouTube source to hires or bit_perfect", () => {
    expect(classifyStreamQualityTier({ mimeType: "audio/flac", bitrate: 1_411_000, bitPerfect: true, lossySource: true })).toBe("top_lossy");
  });

  it("never invents numbers or guesses kbps vs kHz when fields are absent", () => {
    expect(formatStreamMetrics({ mimeType: "audio/opus", bitrate: null, sampleRate: null, bitDepth: null })).toBe("");
    expect(formatStreamMetrics({ mimeType: "audio/opus", bitrate: 160_000, sampleRate: null })).toBe("160 kbps");
    expect(formatStreamMetrics({ mimeType: "audio/flac", bitrate: null, sampleRate: 48_000 })).toBe("48 kHz");
  });

  it("never labels any tier as bad audio", () => {
    for (const spec of Object.values(QUALITY_SEAL_SPECS)) {
      expect(spec.shortLabel.toLowerCase()).not.toContain("bad");
      expect(spec.fullLabel.toLowerCase()).not.toContain("bad");
    }
  });
});

describe("streamQualitySeal honesty tracker", () => {
  it("steps down live when quality drops mid-track, never upgrades mid-track, and upgrades on next track", () => {
    let state = EMPTY_QUALITY_SEAL_TRACKER;

    // Track A starts at ~440 kbps (amber top_lossy)
    state = stepQualitySealTracker(state, "track-a", { bitrate: 440_000, lossySource: true });
    expect(state).toEqual({ trackId: "track-a", tier: "top_lossy", steppedDown: false });

    // Quality drops live to 160 kbps (minty cyan standard)
    state = stepQualitySealTracker(state, "track-a", { bitrate: 160_000, lossySource: true });
    expect(state).toEqual({ trackId: "track-a", tier: "standard", steppedDown: true });

    // Bitrate recovers to 440 kbps on the SAME track -> must NOT upgrade mid-track
    state = stepQualitySealTracker(state, "track-a", { bitrate: 440_000, lossySource: true });
    expect(state).toEqual({ trackId: "track-a", tier: "standard", steppedDown: true });

    // Next track B starts at FLAC hires -> upgrade allowed on next track
    state = stepQualitySealTracker(state, "track-b", { mimeType: "audio/flac", bitrate: 980_000, lossySource: false });
    expect(state).toEqual({ trackId: "track-b", tier: "hires", steppedDown: false });
  });

  it("steps down live from bit_perfect to hires if exclusive/bit-perfect drops mid-track", () => {
    let state = EMPTY_QUALITY_SEAL_TRACKER;
    state = stepQualitySealTracker(state, "local_0123456789abcdef", {
      mimeType: "audio/flac",
      bitrate: 1_411_000,
      sampleRate: 44_100,
      bitDepth: 16,
      bitPerfect: true,
      lossySource: false,
    });
    expect(state.tier).toBe("bit_perfect");

    state = stepQualitySealTracker(state, "local_0123456789abcdef", {
      mimeType: "audio/flac",
      bitrate: 1_411_000,
      sampleRate: 44_100,
      bitPerfect: false,
      lossySource: false,
    });
    expect(state).toEqual({ trackId: "local_0123456789abcdef", tier: "hires", steppedDown: true });

    // Re-engaging bitPerfect mid-track does not upgrade until the next track
    state = stepQualitySealTracker(state, "local_0123456789abcdef", {
      mimeType: "audio/flac",
      bitrate: 1_411_000,
      sampleRate: 44_100,
      bitDepth: 16,
      bitPerfect: true,
      lossySource: false,
    });
    expect(state.tier).toBe("hires");
  });
});

describe("streamQualitySeal measured cap (Step E)", () => {
  const fakeLossless = {
    mimeType: "audio/flac",
    bitrate: 1_411_000,
    sampleRate: 44_100,
    bitDepth: 16,
    bitPerfect: true,
    lossySource: false,
  };

  it("caps a FLAC-labelled upconvert at top_lossy when the brain measures lossy origin", () => {
    expect(classifyStreamQualityTier(fakeLossless)).toBe("bit_perfect");
    const capped = classifyStreamQualityTier({
      ...fakeLossless,
      measured: { spectralCeilingHz: 16_000, lossyOrigin: true, confidence: 0.9 },
    });
    expect(capped).toBe("top_lossy");
    // The cap never carries the engine credit and says why, with the ceiling in the metrics.
    const copy = buildQualitySealCopy(capped, {
      ...fakeLossless,
      measured: { spectralCeilingHz: 16_000, lossyOrigin: true, confidence: 0.9 },
    });
    expect(copy.credit).toBeNull();
    expect(copy.metrics).toContain("ceiling 16 kHz");
    expect(copy.tooltipDetail).toContain("Lossy origin measured in the audio");
    expect(copy.ariaLabel).toContain("Lossy origin measured in the audio");
  });

  it("abstains below the brain's confidence floor — the metadata answer stands", () => {
    expect(
      classifyStreamQualityTier({
        ...fakeLossless,
        measured: { spectralCeilingHz: 16_000, lossyOrigin: true, confidence: 0.3 },
      }),
    ).toBe("bit_perfect");
  });

  it("a measured lossless track keeps its tier; the ceiling still shows in the metrics", () => {
    const signal = {
      ...fakeLossless,
      measured: { spectralCeilingHz: 21_500, lossyOrigin: false, confidence: 0.9 },
    };
    expect(classifyStreamQualityTier(signal)).toBe("bit_perfect");
    expect(formatStreamMetrics(signal)).toContain("ceiling 21.5 kHz");
  });

  it("the step-down tracker demotes live when the measurement lands mid-track", () => {
    let state = stepQualitySealTracker(EMPTY_QUALITY_SEAL_TRACKER, "track-1", fakeLossless);
    expect(state.tier).toBe("bit_perfect");
    state = stepQualitySealTracker(state, "track-1", {
      ...fakeLossless,
      measured: { spectralCeilingHz: 15_500, lossyOrigin: true, confidence: 0.85 },
    });
    expect(state).toEqual({ trackId: "track-1", tier: "top_lossy", steppedDown: true });
  });
});
