/**
 * Honest stream-quality wax-seal tier classification and per-track step-down tracker.
 *
 * Rules:
 * - Reads only actual stream metadata already present in the app (bitrate in bps,
 *   sampleRate in Hz, mimeType, native bitDepth, proven bitPerfect capability),
 *   plus — since Step E — the brain's measurement of the audio itself when the
 *   native path has produced one (`measured`): a confident lossy-origin
 *   measurement caps the tier at top_lossy regardless of metadata claims.
 * - Never invents numbers or guesses kbps vs kHz.
 * - Honesty: displays actual quality, steps down live if quality drops mid-track,
 *   and only upgrades on the next track.
 * - No tier is ever labelled "bad audio".
 * - Engine credit ("powered by Deviant Audio Engine") appears only on high-res /
 *   nearly lossless and metallic gold bit-perfect tiers — never on minty cyan or
 *   other lossy tiers.
 */

export type QualitySealTier =
  | "standard"
  | "mid"
  | "higher_mid"
  | "top_lossy"
  | "hires"
  | "bit_perfect";

/**
 * A brain measurement of the audio itself (Step E, Deviant NomosLock™
 * `QualityReport` via the native path) — as opposed to the stream's
 * metadata claims, which are all the other fields are.
 */
export interface MeasuredQualitySignal {
  /** Highest frequency with real content, Hz. */
  spectralCeilingHz: number;
  /** True only on corroborated lossy-origin evidence in the audio. */
  lossyOrigin: boolean;
  /** The brain's confidence in the measurement (0..=1). */
  confidence: number;
}

/**
 * The brain's own confidence floor (`MIN_QUALITY_CONFIDENCE` in
 * nomoslock's spectrum module): a measurement below it abstains and
 * must not move the seal.
 */
export const MEASURED_QUALITY_MIN_CONFIDENCE = 0.45;

export interface StreamQualitySignal {
  mimeType?: string | null;
  /** Actual stream bitrate in bits per second (bps), e.g. 160_000 = 160 kbps. */
  bitrate?: number | null;
  /** Actual sample rate in Hz, e.g. 48_000 = 48 kHz. */
  sampleRate?: number | null;
  /** Actual valid bit depth (e.g. 16 or 24) when reported by native output. */
  bitDepth?: number | null;
  /** True only when the active output engine proves bit-perfect delivery. */
  bitPerfect?: boolean;
  /** True when the source is known lossy (e.g. YouTube / YouTube Music streams). */
  lossySource?: boolean;
  /** Step E: the brain's measurement of the playing audio, when the native path has produced one. */
  measured?: MeasuredQualitySignal | null;
}

export interface QualitySealSpec {
  tier: QualitySealTier;
  rank: number;
  /** Short legible label for the player bottom (>= 8px text floor). */
  shortLabel: string;
  /** Full plain-language tier name for tooltips and screen readers (grayscale-safe). */
  fullLabel: string;
  /** Whether the tier carries the Deviant Audio Engine credit. */
  engineCredit: boolean;
  /** Metallic wax-seal palette (east / upper-right light source). Amber is never orange. */
  palette: {
    specular: string;
    highlight: string;
    mid: string;
    deep: string;
    rim: string;
    emblem: string;
    text: string;
  };
}

export const DEVIANT_AUDIO_ENGINE_CREDIT = "powered by Deviant Audio Engine";

export const TIER_RANK: Record<QualitySealTier, number> = {
  standard: 0,
  mid: 1,
  higher_mid: 2,
  top_lossy: 3,
  hires: 4,
  bit_perfect: 5,
};

export const QUALITY_SEAL_SPECS: Record<QualitySealTier, QualitySealSpec> = {
  standard: {
    tier: "standard",
    rank: 0,
    shortLabel: "Standard",
    fullLabel: "Standard Stream",
    engineCredit: false,
    palette: {
      specular: "#D7FFF7",
      highlight: "#7CEAD8",
      mid: "#2EC4B6",
      deep: "#146F68",
      rim: "#0E4F4A",
      emblem: "#0A3A36",
      text: "#9CF4E6",
    },
  },
  mid: {
    tier: "mid",
    rank: 1,
    shortLabel: "Mid",
    fullLabel: "Mid-Bitrate Stream",
    engineCredit: false,
    palette: {
      specular: "#DCEEFF",
      highlight: "#7EC0FF",
      mid: "#3B82F6",
      deep: "#1D4ED8",
      rim: "#173799",
      emblem: "#0F2568",
      text: "#A9D4FF",
    },
  },
  higher_mid: {
    tier: "higher_mid",
    rank: 2,
    shortLabel: "High",
    fullLabel: "High-Bitrate Stream",
    engineCredit: false,
    palette: {
      specular: "#FFE0F2",
      highlight: "#FF8DC9",
      mid: "#E83E8C",
      deep: "#9D174D",
      rim: "#6E0F36",
      emblem: "#4A0924",
      text: "#FFB8DF",
    },
  },
  top_lossy: {
    tier: "top_lossy",
    rank: 3,
    shortLabel: "Top Lossy",
    fullLabel: "Top Lossy Stream",
    engineCredit: false,
    // Warm honey-amber gold (explicitly not orange).
    palette: {
      specular: "#FFF6CC",
      highlight: "#F5D76E",
      mid: "#D4A72C",
      deep: "#8A680E",
      rim: "#5E4608",
      emblem: "#3E2E04",
      text: "#F8E396",
    },
  },
  hires: {
    tier: "hires",
    rank: 4,
    shortLabel: "Hi-Res",
    fullLabel: "High-Res / Nearly Lossless",
    engineCredit: true,
    palette: {
      specular: "#FFFFFF",
      highlight: "#E6ECF5",
      mid: "#AEB9CC",
      deep: "#5B677D",
      rim: "#3A4456",
      emblem: "#242B38",
      text: "#E6ECF5",
    },
  },
  bit_perfect: {
    tier: "bit_perfect",
    rank: 5,
    shortLabel: "Bit-Perfect",
    fullLabel: "Bit-Perfect Lossless",
    engineCredit: true,
    palette: {
      specular: "#FFFBE0",
      highlight: "#F7DC79",
      mid: "#D9A926",
      deep: "#8A6208",
      rim: "#593D04",
      emblem: "#3B2702",
      text: "#FCE79C",
    },
  },
};

const LOSSLESS_CODEC_RE = /\b(flac|alac|wav|wave|pcm|l16|l24|aiff|ape|wavpack|dsd)\b/i;

export function isLosslessMimeType(mimeType?: string | null): boolean {
  if (!mimeType) return false;
  return LOSSLESS_CODEC_RE.test(mimeType);
}

/** Convert actual bps bitrate to rounded kbps, or null when absent/invalid. */
export function bitrateToKbps(bitrate?: number | null): number | null {
  if (typeof bitrate !== "number" || !Number.isFinite(bitrate) || bitrate <= 0) return null;
  return Math.round(bitrate / 1000);
}

/**
 * Classify actual stream metadata into a wax-seal tier.
 * Anchors:
 * - < 200 kbps (or unknown lossy): minty cyan ("standard"), NO engine credit
 * - ~220 kbps (200–279 kbps): blue ("mid")
 * - ~320 kbps (280–399 kbps): pink ("higher_mid")
 * - ~440 kbps (400–699 kbps lossy): amber ("top_lossy", not orange)
 * - lossless codec or >= 700 kbps non-lossy: "hires" + Deviant Audio Engine credit
 * - proven bitPerfect + lossless/hires: metallic gold ("bit_perfect") + credit + resolution/bitrate
 */
/** True when a measurement is confident enough to act on (else it abstains). */
export function measuredLossyOrigin(signal: StreamQualitySignal): boolean {
  const measured = signal.measured;
  return (
    !!measured &&
    measured.lossyOrigin &&
    measured.confidence >= MEASURED_QUALITY_MIN_CONFIDENCE
  );
}

export function classifyStreamQualityTier(signal: StreamQualitySignal): QualitySealTier {
  const kbps = bitrateToKbps(signal.bitrate);
  const losslessCodec = !signal.lossySource && isLosslessMimeType(signal.mimeType);
  const highResRate = !signal.lossySource && kbps !== null && kbps >= 700;

  let tier: QualitySealTier;
  if (signal.bitPerfect && (losslessCodec || highResRate)) {
    tier = "bit_perfect";
  } else if (losslessCodec || highResRate) {
    tier = "hires";
  } else if (kbps !== null) {
    if (kbps >= 400) tier = "top_lossy";
    else if (kbps >= 280) tier = "higher_mid";
    else if (kbps >= 200) tier = "mid";
    else tier = "standard";
  } else {
    tier = "standard";
  }

  // Step E measured cap: when the brain has actually measured the
  // audio and found corroborated lossy origin at confident strength,
  // the tier caps at the top lossy tier no matter what the container
  // or bitrate claims — a FLAC-labelled upconvert ("fake lossless")
  // can no longer read as hi-res or bit-perfect. The step-down tracker
  // performs the live demotion when the measurement lands mid-track.
  if (measuredLossyOrigin(signal) && TIER_RANK[tier] > TIER_RANK.top_lossy) {
    return "top_lossy";
  }
  return tier;
}

/** Format only actual present stream metrics without inventing or guessing units. */
export function formatStreamMetrics(signal: StreamQualitySignal): string {
  const parts: string[] = [];
  if (typeof signal.bitDepth === "number" && Number.isFinite(signal.bitDepth) && signal.bitDepth > 0) {
    parts.push(`${Math.round(signal.bitDepth)}-bit`);
  }
  if (typeof signal.sampleRate === "number" && Number.isFinite(signal.sampleRate) && signal.sampleRate > 0) {
    parts.push(`${Number((signal.sampleRate / 1000).toFixed(1))} kHz`);
  }
  const kbps = bitrateToKbps(signal.bitrate);
  if (kbps !== null) {
    parts.push(`${kbps} kbps`);
  }
  // The measured spectral ceiling rides along when a measurement
  // exists: it is the number that exposes a fake-lossless upconvert.
  const ceiling = signal.measured?.spectralCeilingHz;
  if (typeof ceiling === "number" && Number.isFinite(ceiling) && ceiling > 0) {
    parts.push(`ceiling ${Number((ceiling / 1000).toFixed(1))} kHz`);
  }
  return parts.join(" · ");
}

export interface QualitySealTrackerState {
  trackId: string | null;
  tier: QualitySealTier | null;
  steppedDown: boolean;
}

export const EMPTY_QUALITY_SEAL_TRACKER: QualitySealTrackerState = {
  trackId: null,
  tier: null,
  steppedDown: false,
};

/**
 * Pure honesty state transition:
 * - Resets when `trackId` changes (upgrades allowed only at the next track).
 * - Steps down live if quality drops during the current track.
 * - Never upgrades mid-track if quality later recovers.
 */
export function stepQualitySealTracker(
  prev: QualitySealTrackerState,
  trackId: string | null,
  signal: StreamQualitySignal | null,
): QualitySealTrackerState {
  if (trackId !== prev.trackId) {
    if (!trackId || !signal) {
      return { trackId, tier: null, steppedDown: false };
    }
    return {
      trackId,
      tier: classifyStreamQualityTier(signal),
      steppedDown: false,
    };
  }

  if (!signal) return prev;

  const liveTier = classifyStreamQualityTier(signal);
  if (prev.tier === null) {
    return { trackId, tier: liveTier, steppedDown: false };
  }

  if (TIER_RANK[liveTier] < TIER_RANK[prev.tier]) {
    return { trackId, tier: liveTier, steppedDown: true };
  }

  return prev;
}

export interface QualitySealCopy {
  /** Concise tooltip heading (<= 8 words for GlobalTooltip). */
  tooltipTitle: string;
  /** Plain-language detail line for GlobalTooltip and screen readers. */
  tooltipDetail: string;
  /** Complete grayscale-safe aria-label carrying tier, metrics, and credit (when applicable). */
  ariaLabel: string;
  /** Optional engine credit string (null on standard/lossy tiers). */
  credit: string | null;
  /** Actual formatted metrics string (empty if none present). */
  metrics: string;
}

export function buildQualitySealCopy(
  tier: QualitySealTier,
  signal: StreamQualitySignal,
  steppedDown = false,
): QualitySealCopy {
  const spec = QUALITY_SEAL_SPECS[tier];
  const metrics = formatStreamMetrics(signal);
  const credit = spec.engineCredit ? DEVIANT_AUDIO_ENGINE_CREDIT : null;

  const tooltipTitle = metrics ? `${spec.fullLabel} (${metrics})` : spec.fullLabel;
  const detailParts: string[] = [];
  if (signal.lossySource) detailParts.push("Lossy source");
  if (measuredLossyOrigin(signal)) detailParts.push("Lossy origin measured in the audio");
  if (credit) detailParts.push(credit);
  if (steppedDown) detailParts.push("Stepped down live with stream quality");
  const tooltipDetail = detailParts.join(" · ");

  const ariaParts = [
    spec.fullLabel,
    metrics || null,
    signal.lossySource ? "Lossy source" : null,
    measuredLossyOrigin(signal) ? "Lossy origin measured in the audio" : null,
    credit,
  ].filter(Boolean);
  return {
    tooltipTitle,
    tooltipDetail,
    ariaLabel: ariaParts.join(" — "),
    credit,
    metrics,
  };
}
