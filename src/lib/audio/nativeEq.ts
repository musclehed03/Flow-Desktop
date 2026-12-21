/**
 * Step E (Designer Core-Engine™): the native EQ curve shape and the
 * `EqGraphSpec` → native mapping.
 *
 * When the native path carries the audio, the curve is applied by the
 * Deviant Multimedia Engine™ hands' own DSP stage (Rust:
 * `services/native_eq.rs` + `dae_apply_eq_json`) instead of the WebAudio
 * `EqChain`. The mapping is deliberately boring: the same bands the
 * chain would run, in the same order, with bass boost folded in as its
 * 60 Hz low shelf — exactly the shape the chain itself runs it as
 * (`eqChain.ts` glides a dedicated lowshelf at
 * `EqLimits.BASS_BOOST_FREQUENCY` with the default shelf Q). One
 * difference is the point of the step: shelf Q travels as stored, where
 * WebAudio forces shelves to 1/√2.
 *
 * This module is also the curve-source seam Step E-Auto builds on: a
 * future source produces a `NativeEqCurve` and hands it to the same
 * apply + verify path; there is no second EQ path.
 */
import { graphChangesSound, type EqGraphSpec } from "./eq/graphPlan";
import { EqLimits, type EqBand } from "./eq/models";

/** One band in the engine's EQ document shape (the Rust mirror is `NativeEqBand`). */
export interface NativeEqBand {
  frequency: number;
  gain: number;
  q: number;
  type: EqBand["type"];
  enabled: boolean;
}

/** The curve the native path applies: preamp plus bands. */
export interface NativeEqCurve {
  preampDb: number;
  bands: NativeEqBand[];
}

export const FLAT_NATIVE_EQ: NativeEqCurve = { preampDb: 0, bands: [] };

/**
 * The native curve for a graph spec, or `null` when the spec does not
 * change the sound (disabled or all-flat) — `null` clears the native
 * curve, so the engine's DSP goes identity rather than running a
 * stored stale curve.
 */
export function eqGraphSpecToNativeCurve(spec: EqGraphSpec, sampleRate: number): NativeEqCurve | null {
  if (!graphChangesSound(spec, sampleRate)) return null;
  const bands: NativeEqBand[] = spec.bands.map((band) => ({
    frequency: band.frequency,
    gain: band.gain,
    q: band.q,
    type: band.type,
    enabled: band.enabled,
  }));
  if (spec.bassBoostDb > 0) {
    bands.push({
      frequency: EqLimits.BASS_BOOST_FREQUENCY,
      gain: spec.bassBoostDb,
      q: EqLimits.DEFAULT_SHELF_Q,
      type: "LOW_SHELF",
      enabled: true,
    });
  }
  return { preampDb: spec.preampDb, bands };
}

/** The brain's live verdict on the applied curve (Rust: `EqVerification`). */
export interface EqVerification {
  status: "verified" | "rejected" | "not_measured";
  verified: boolean;
  reasons: string[];
}

/** What the brain measured about the playing track itself (Rust: `MeasuredQuality`). */
export interface MeasuredQuality {
  spectralCeilingHz: number;
  contentSampleRate: number;
  lossyOrigin: boolean;
  originClass: string;
  confidence: number;
}

/** The Step E snapshot the native state carries (Rust: `NativeEqStatus`). */
export interface NativeEqStatus {
  eqVerification: EqVerification;
  measuredQuality: MeasuredQuality | null;
}

export const EMPTY_EQ_VERIFICATION: EqVerification = {
  status: "not_measured",
  verified: false,
  reasons: ["no EQ change measured yet"],
};
