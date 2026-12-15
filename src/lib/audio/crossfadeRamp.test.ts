import { describe, expect, it, vi } from "vitest";

import { fadeInGain, fadeOutGain, resetFade, scheduleFade, type CrossfadeCurve } from "./crossfadeRamp";

const CURVES: CrossfadeCurve[] = ["EQUAL_POWER", "S_CURVE", "HOLD", "GENTLE"];

describe("fade curves", () => {
  it.each(CURVES)("%s runs from one song to the other", (curve) => {
    expect(fadeOutGain(0, curve)).toBeCloseTo(1);
    expect(fadeInGain(0, curve)).toBeCloseTo(0);
    expect(fadeOutGain(1, curve)).toBeCloseTo(0);
    expect(fadeInGain(1, curve)).toBeCloseTo(1);
  });

  it("keeps the loudness all through an equal-power fade", () => {
    for (const t of [0.2, 0.5, 0.8]) {
      expect(fadeOutGain(t, "EQUAL_POWER") ** 2 + fadeInGain(t, "EQUAL_POWER") ** 2).toBeCloseTo(1, 5);
    }
  });

  it("gives Android's gains halfway through", () => {
    expect(fadeOutGain(0.5, "HOLD")).toBeCloseTo(0.875, 5);
    expect(fadeInGain(0.5, "HOLD")).toBeCloseTo(0.7071, 4);
    expect(fadeOutGain(0.5, "GENTLE")).toBeCloseTo(0.25, 5);
    expect(fadeInGain(0.5, "GENTLE")).toBeCloseTo(0.7071, 4);
    expect(fadeOutGain(0.5, "S_CURVE")).toBeCloseTo(0.5, 5);
    expect(fadeInGain(0.25, "S_CURVE")).toBeCloseTo(0.15625, 5);
  });
});

describe("WebAudio fade scheduling and reset", () => {
  /** Spec-like AudioParam: throws NotSupportedError if an active curve overlaps a new event. */
  function specParam(initial = 1) {
    let activeCurve: { start: number; end: number } | null = null;
    const param = {
      value: initial,
      cancelScheduledValues: vi.fn((cancelTime: number) => {
        if (activeCurve && activeCurve.start >= cancelTime) activeCurve = null;
      }),
      setValueCurveAtTime: vi.fn((curve: Float32Array, start: number, duration: number) => {
        if (activeCurve && start < activeCurve.end) {
          throw new DOMException("setValueCurveAtTime overlaps existing curve", "NotSupportedError");
        }
        activeCurve = { start, end: start + duration };
        param.value = curve[curve.length - 1] ?? param.value;
      }),
      setValueAtTime: vi.fn((value: number, time: number) => {
        if (activeCurve && time >= activeCurve.start && time < activeCurve.end) {
          throw new DOMException("setValueAtTime overlaps setValueCurveAtTime", "NotSupportedError");
        }
        param.value = value;
      }),
    };
    return param as unknown as AudioParam & {
      cancelScheduledValues: ReturnType<typeof vi.fn>;
      setValueCurveAtTime: ReturnType<typeof vi.fn>;
      setValueAtTime: ReturnType<typeof vi.fn>;
    };
  }

  it("clears an active 10s curve without throwing when reset before the audio clock finishes", () => {
    const param = specParam(1);
    scheduleFade(param, "out", 5, 10, "EQUAL_POWER");
    expect(param.value).toBeCloseTo(0, 5);

    // Wall-clock timer fires while ctx.currentTime is still slightly inside [5, 15].
    expect(() => resetFade(param, 14.95)).not.toThrow();
    expect(param.cancelScheduledValues).toHaveBeenLastCalledWith(0);
    expect(param.value).toBe(1);
  });

  it("replaces an in-progress curve cleanly when a new fade starts mid-ramp", () => {
    const param = specParam(1);
    scheduleFade(param, "out", 2, 10, "EQUAL_POWER");
    expect(() => scheduleFade(param, "in", 6, 4, "EQUAL_POWER")).not.toThrow();
    expect(param.value).toBeCloseTo(1, 5);
  });
});
