import { describe, expect, it } from "vitest";

import {
  AUTO_EQ_BAND_CENTERS,
  autoCurveToDrawnBands,
  buildAutoEqConfig,
  interpolateAnchors,
  matchDeviceProfile,
} from "./autoEq";
import { DEVICE_EQ_PROFILES } from "./autoEqProfiles";
import type { NativeAudioDevice } from "./nativeAudio";

const device = (id: string, name: string): NativeAudioDevice => ({ id, name });
const profile = (id: string) => DEVICE_EQ_PROFILES.find((p) => p.id === id)!;
const gainAt = (gains: number[], hz: number) => gains[AUTO_EQ_BAND_CENTERS.findIndex((c) => c >= hz)]!;

describe("autoEq band layout + interpolation", () => {
  it("uses the brain's 31 geometric centers over 20 Hz–20 kHz", () => {
    expect(AUTO_EQ_BAND_CENTERS).toHaveLength(31);
    expect(AUTO_EQ_BAND_CENTERS[0]).toBeCloseTo(22.4, 0);
    expect(AUTO_EQ_BAND_CENTERS[30]).toBeCloseTo(17_858, -2);
    for (let i = 1; i < 31; i++) {
      expect(AUTO_EQ_BAND_CENTERS[i]! / AUTO_EQ_BAND_CENTERS[i - 1]!).toBeCloseTo(Math.pow(10, 3 / 31), 5);
    }
  });

  it("interpolates anchors in log frequency and holds the ends flat", () => {
    const gains = interpolateAnchors([
      { frequency: 100, gainDb: 0 },
      { frequency: 1_000, gainDb: 10 },
    ]);
    expect(gainAt(gains, 100)).toBeCloseTo(0, 0);
    expect(gainAt(gains, 1_000)).toBeCloseTo(10, 0);
    // Geometric midpoint of 100–1000 Hz is ~316 Hz: half the gain.
    expect(gainAt(gains, 316)).toBeCloseTo(5, 0);
    // Below the first anchor and above the last, the end gains hold.
    expect(gains[0]).toBe(0);
    expect(gains[30]).toBe(10);
  });
});

describe("autoEq device profiles (Sonja's device classes)", () => {
  it("matches the CM01 DAC class and keeps its compensation near-flat", () => {
    const matched = matchDeviceProfile([device("usb-1", "CM01 DAC")], "usb-1");
    expect(matched?.id).toBe("headphone-dac");
    const gains = interpolateAnchors(matched!.anchors);
    expect(Math.max(...gains.map(Math.abs))).toBeLessThanOrEqual(1);
  });

  it("gives laptop speakers the harmonic fake-bass shape, not raw sub-bass", () => {
    const matched = matchDeviceProfile([device("alsa-1", "Surface Laptop Speakers")], null);
    expect(matched?.id).toBe("laptop-speaker");
    const gains = interpolateAnchors(matched!.anchors);
    // The fundamental a tiny driver cannot play is cut, the harmonic
    // region above it is lifted — her Sonja Mix Surface trick.
    expect(gainAt(gains, 45)).toBeLessThan(0);
    expect(gainAt(gains, 250)).toBeGreaterThan(3);
    expect(gainAt(gains, 250)).toBeGreaterThan(gainAt(gains, 45));
  });

  it("matches her Bluetooth speaker and the TV class", () => {
    expect(matchDeviceProfile([device("bt-1", "SP-0254 SPK")], "bt-1")?.id).toBe("bluetooth-speaker");
    expect(matchDeviceProfile([device("hdmi-1", "HDMI Output")], "hdmi-1")?.id).toBe("tv");
  });

  it("an unknown device matches nothing — no compensation is claimed", () => {
    expect(matchDeviceProfile([device("x", "Mystery USB Gadget 9000")], "x")).toBeNull();
    expect(matchDeviceProfile([], null)).toBeNull();
  });
});

describe("buildAutoEqConfig", () => {
  it("unknown device → track + taste only: no device gains, no profile id", () => {
    const config = buildAutoEqConfig({ enabled: true, profile: null });
    expect(config.deviceGainsDb).toBeNull();
    expect(config.deviceProfileId).toBeNull();
    expect(config.tasteGainsDb).toHaveLength(31);
    // Her taste anchor is a gentle tilt, never a smiley face.
    expect(Math.max(...config.tasteGainsDb.map(Math.abs))).toBeLessThanOrEqual(1.5);
    expect(config.takeover).toBe(false);
  });

  it("known device → 31 device gains ride along with the profile id", () => {
    const config = buildAutoEqConfig({ enabled: true, takeover: true, profile: profile("laptop-speaker") });
    expect(config.deviceProfileId).toBe("laptop-speaker");
    expect(config.deviceGainsDb).toHaveLength(31);
    expect(config.takeover).toBe(true);
  });
});

describe("autoCurveToDrawnBands", () => {
  it("maps a generated curve for the response graph, and null to nothing", () => {
    expect(autoCurveToDrawnBands(null)).toEqual([]);
    const bands = autoCurveToDrawnBands({
      preampDb: -3,
      bands: [{ frequency: 250, gain: 4, q: 4.48, type: "PEAK", enabled: true }],
    });
    expect(bands).toEqual([{ frequency: 250, gain: 4, q: 4.48, type: "PEAK", enabled: true }]);
  });
});
