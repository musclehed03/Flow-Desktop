import { GraphicEq, roundTo } from "./limits";
import type { EqState } from "./models";
import { defaultEqState, sanitizeState } from "./stateOps";
import { profileStorage } from "../../storage/profileStorage";

/** Where the first desktop equalizer kept its switch and ten gains, beside the music volume. */
export const LEGACY_MUSIC_CONFIG_KEY = "flow_music_player";

export interface LegacyEqConfig {
  eqEnabled?: unknown;
  eqGains?: unknown;
}

/**
 * The first desktop equalizer as an `EqState`, or null when it was never used. Its ten bands sat
 * on standard octaves (32..16k Hz), so the gains carry over onto the 31-band graphic curve by
 * log-frequency interpolation; a 31-band array carries over directly.
 */
export function migrateLegacyEq(config: LegacyEqConfig | null): EqState | null {
  if (!config) return null;
  const raw = Array.isArray(config.eqGains) ? config.eqGains : [];
  const clampGain = (value: unknown) => {
    const numeric = Number(value);
    const gain = Number.isFinite(numeric) ? Math.max(-GraphicEq.MAX_GAIN, Math.min(GraphicEq.MAX_GAIN, numeric)) : 0;
    return roundTo(gain, GraphicEq.STEP);
  };
  const gains =
    raw.length === GraphicEq.FREQUENCIES.length
      ? GraphicEq.FREQUENCIES.map((_, i) => clampGain(raw[i]))
      : raw.length === GraphicEq.LEGACY_15_FREQUENCIES.length
        ? GraphicEq.resampleGains(
            GraphicEq.LEGACY_15_FREQUENCIES,
            GraphicEq.LEGACY_15_FREQUENCIES.map((_, i) => clampGain(raw[i])),
          )
        : GraphicEq.resampleGains(
            GraphicEq.LEGACY_10_FREQUENCIES,
            GraphicEq.LEGACY_10_FREQUENCIES.map((_, i) => clampGain(raw[i])),
          );
  const enabled = config.eqEnabled === true;
  if (!enabled && gains.every((g) => g === 0)) return null;
  return sanitizeState({
    ...defaultEqState(),
    enabled,
    mode: "GRAPHIC",
    graphic: { presetId: null, curve: GraphicEq.curveOf(gains) },
  });
}

/** The legacy fields as the old store saved them, or null when there are none. */
export function readLegacyEqConfig(): LegacyEqConfig | null {
  try {
    const saved = profileStorage.getItem(LEGACY_MUSIC_CONFIG_KEY);
    if (!saved) return null;
    const parsed: unknown = JSON.parse(saved);
    return typeof parsed === "object" && parsed !== null ? (parsed as LegacyEqConfig) : null;
  } catch {
    return null;
  }
}
