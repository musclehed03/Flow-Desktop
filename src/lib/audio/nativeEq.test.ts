import { describe, expect, it } from "vitest";

import type { EqGraphSpec } from "./eq/graphPlan";
import { eqGraphSpecToNativeCurve } from "./nativeEq";

const spec = (patch: Partial<EqGraphSpec>): EqGraphSpec => ({
  enabled: true,
  preampDb: 0,
  bands: [],
  bassBoostDb: 0,
  ...patch,
});

describe("eqGraphSpecToNativeCurve (Step E)", () => {
  it("maps bands in stored order with preamp, exactly as the chain would run them", () => {
    const curve = eqGraphSpecToNativeCurve(
      spec({
        preampDb: -3,
        bands: [
          { frequency: 200, gain: 4, q: 0.707, type: "LOW_SHELF", enabled: true },
          { frequency: 1000, gain: 6, q: 1, type: "PEAK", enabled: true },
        ],
      }),
      48_000,
    );
    expect(curve).toEqual({
      preampDb: -3,
      bands: [
        { frequency: 200, gain: 4, q: 0.707, type: "LOW_SHELF", enabled: true },
        { frequency: 1000, gain: 6, q: 1, type: "PEAK", enabled: true },
      ],
    });
  });

  it("keeps the stored shelf Q — the WebAudio 1/√2 shelf distortion is the thing being fixed", () => {
    const curve = eqGraphSpecToNativeCurve(
      spec({ bands: [{ frequency: 8000, gain: -5, q: 0.9, type: "HIGH_SHELF", enabled: true }] }),
      48_000,
    );
    expect(curve?.bands[0]?.q).toBe(0.9);
  });

  it("folds bass boost in as its 60 Hz low shelf, the shape the chain runs it as", () => {
    const curve = eqGraphSpecToNativeCurve(spec({ bassBoostDb: 6 }), 48_000);
    expect(curve?.bands).toEqual([
      { frequency: 60, gain: 6, q: 0.707, type: "LOW_SHELF", enabled: true },
    ]);
  });

  it("returns null for a disabled or all-flat spec, so the native curve clears instead of going stale", () => {
    expect(eqGraphSpecToNativeCurve(spec({ enabled: false, preampDb: -3 }), 48_000)).toBeNull();
    expect(
      eqGraphSpecToNativeCurve(
        spec({ bands: [{ frequency: 1000, gain: 0, q: 1, type: "PEAK", enabled: true }] }),
        48_000,
      ),
    ).toBeNull();
  });

  it("keeps a preamp-only curve (it changes the sound on its own)", () => {
    expect(eqGraphSpecToNativeCurve(spec({ preampDb: -6 }), 48_000)).toEqual({
      preampDb: -6,
      bands: [],
    });
  });
});
