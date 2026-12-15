import { describe, expect, it } from "vitest";

import { GraphicEq } from "./limits";
import { migrateLegacyEq } from "./legacyMigration";
import { decodeEqState, encodeEqState } from "./stateJson";
import { defaultEqState, statesEqual } from "./stateOps";

// What Android's EqStateJson.encode writes (kotlinx, encodeDefaults), trimmed to one band.
const ANDROID_JSON = `{"version":1,"enabled":true,"mode":"PARAMETRIC",
"parametric":{"presetId":"builtin:rock","curve":{"preamp":0.0,"bands":[{"frequency":60.0,"gain":5.0,"q":0.707,"type":"LOW_SHELF","enabled":true}]}},
"graphic":{"presetId":null,"curve":{"preamp":0.0,"bands":[]}},
"autoPreamp":true,"bassBoost":2.5,
"userPresets":[{"id":"user:1","name":"Car","curve":{"preamp":-1.0,"bands":[]},"mode":"GRAPHIC","imported":false}]}`;

describe("EqStateJson", () => {
  it("reads Android's JSON, repairing what the schema allows", () => {
    const state = decodeEqState(ANDROID_JSON)!;
    expect(state.parametric.presetId).toBe("builtin:rock");
    expect(state.parametric.curve.bands[0]).toEqual({
      frequency: 60,
      gain: 5,
      q: 0.707,
      type: "LOW_SHELF",
      enabled: true,
    });
    expect(state.bassBoost).toBe(2.5);
    expect(state.userPresets[0]!.mode).toBe("GRAPHIC");
    // A graphic curve that is not ten bands becomes flat, as Android's sanitizer does.
    expect(state.graphic.curve).toEqual(GraphicEq.flatCurve());
  });

  it("writes every field Android reads, under the same names", () => {
    const parsed = JSON.parse(encodeEqState(defaultEqState()));
    expect(Object.keys(parsed)).toEqual([
      "version",
      "enabled",
      "mode",
      "parametric",
      "graphic",
      "autoPreamp",
      "bassBoost",
      "spatialSound",
      "userPresets",
    ]);
    expect(parsed.parametric).toEqual({ presetId: "builtin:flat", curve: { preamp: 0, bands: [] } });
    expect(parsed.graphic.presetId).toBeNull();
    expect(parsed.graphic.curve.bands).toHaveLength(31);
    expect(parsed.graphic.curve.bands[0]).toEqual({ frequency: 20, gain: 0, q: 4.32, type: "PEAK", enabled: true });
    expect(parsed.graphic.curve.bands[30]).toEqual({ frequency: 20_000, gain: 0, q: 4.32, type: "PEAK", enabled: true });
  });

  it("an empty object is the default state, and a wrong type rejects the whole value", () => {
    expect(statesEqual(decodeEqState("{}")!, defaultEqState())).toBe(true);
    expect(decodeEqState(`{"enabled":"yes"}`)).toBeNull();
    expect(decodeEqState(`{"mode":"SPECTRAL"}`)).toBeNull();
    expect(decodeEqState("[]")).toBeNull();
    expect(decodeEqState(`{"spatialSound":"LOUD"}`)).toBeNull();
  });

  it("keeps Android's spatial sound through a Desktop save", () => {
    const fromPhone = ANDROID_JSON.replace(`"bassBoost":2.5,`, `"bassBoost":2.5,"spatialSound":"HIGH",`);
    const state = decodeEqState(fromPhone)!;
    expect(state.spatialSound).toBe("HIGH");
    const saved = JSON.parse(encodeEqState({ ...state, bassBoost: 4 }));
    expect(saved.spatialSound).toBe("HIGH");
    expect(decodeEqState(ANDROID_JSON)!.spatialSound).toBe("OFF");
  });
  it("migrates a saved 10-band graphic state and graphic preset to 31 bands while preserving settings", () => {
    const legacy10Bands = GraphicEq.LEGACY_10_FREQUENCIES.map((frequency, i) => ({
      frequency,
      gain: [6, 5, 4, 2, 0, 0, 0, 0, 1, 2.5][i],
      q: 1.41,
      type: "PEAK",
      enabled: true,
    }));
    const raw = JSON.stringify({
      version: 1,
      enabled: true,
      mode: "GRAPHIC",
      parametric: { presetId: "builtin:rock", curve: { preamp: 0, bands: [] } },
      graphic: { presetId: "user:old", curve: { preamp: -2, bands: legacy10Bands } },
      autoPreamp: false,
      bassBoost: 4.5,
      spatialSound: "MEDIUM",
      userPresets: [
        { id: "user:old", name: "Old 10", curve: { preamp: -2, bands: legacy10Bands }, mode: "GRAPHIC", imported: false },
      ],
    });
    const decoded = decodeEqState(raw)!;
    expect(decoded.mode).toBe("GRAPHIC");
    expect(decoded.autoPreamp).toBe(false);
    expect(decoded.bassBoost).toBe(4.5);
    expect(decoded.spatialSound).toBe("MEDIUM");
    expect(decoded.graphic.presetId).toBe("user:old");
    expect(decoded.graphic.curve.preamp).toBe(-2);
    expect(decoded.graphic.curve.bands).toHaveLength(31);
    expect(decoded.userPresets[0]!.curve.bands).toHaveLength(31);
    expect(decoded.graphic.curve).toEqual(decoded.userPresets[0]!.curve);
    const byFreq = new Map(decoded.graphic.curve.bands.map((b) => [b.frequency, b.gain]));
    expect(byFreq.get(31.5)).toBe(6);
    expect(byFreq.get(63)).toBe(5);
    expect(byFreq.get(125)).toBe(4);
    expect(byFreq.get(250)).toBe(2);
    expect(byFreq.get(1_000)).toBe(0);
    expect(byFreq.get(8_000)).toBe(1);
    expect(byFreq.get(16_000)).toBe(2.5);
  });
});

describe("migrateLegacyEq", () => {
  it("carries the old ten gains over onto the 31-band graphic curve", () => {
    const state = migrateLegacyEq({ eqEnabled: true, eqGains: [6, 5, 4, 2, 0, 0, 0, 0, 1, 2.3] })!;
    expect(state.enabled).toBe(true);
    expect(state.mode).toBe("GRAPHIC");
    expect(state.graphic.presetId).toBeNull();
    expect(state.graphic.curve.bands).toHaveLength(31);
    const byFreq = new Map(state.graphic.curve.bands.map((b) => [b.frequency, b.gain]));
    expect(byFreq.get(31.5)).toBe(6);
    expect(byFreq.get(63)).toBe(5);
    expect(byFreq.get(125)).toBe(4);
    expect(byFreq.get(250)).toBe(2);
    expect(byFreq.get(500)).toBe(0);
    expect(byFreq.get(8_000)).toBe(1);
    expect(byFreq.get(16_000)).toBe(2.5);
    expect(state.graphic.curve.bands.every((b) => b.type === "PEAK")).toBe(true);
  });

  it("migrates nothing when the old equalizer was never used", () => {
    expect(migrateLegacyEq(null)).toBeNull();
    expect(migrateLegacyEq({ eqEnabled: false, eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] })).toBeNull();
    expect(migrateLegacyEq({ volume: 0.4 } as never)).toBeNull();
  });

  it("keeps a curve that was switched off, off", () => {
    const state = migrateLegacyEq({ eqEnabled: false, eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 3] })!;
    expect(state.enabled).toBe(false);
    const byFreq = new Map(state.graphic.curve.bands.map((b) => [b.frequency, b.gain]));
    expect(byFreq.get(16_000)).toBe(3);
    expect(byFreq.get(20_000)).toBe(3);
  });
});
