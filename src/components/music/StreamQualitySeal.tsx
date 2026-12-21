import { useId, useMemo, useRef } from "react";
import { activeOutputEngine } from "../../lib/audio/outputEngine";
import {
  EMPTY_QUALITY_SEAL_TRACKER,
  QUALITY_SEAL_SPECS,
  buildQualitySealCopy,
  isLosslessMimeType,
  stepQualitySealTracker,
  type QualitySealTier,
  type QualitySealTrackerState,
  type StreamQualitySignal,
} from "../../lib/audio/streamQualitySeal";
import { isLocalMediaId } from "../../lib/localMediaId";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";

export type StreamQualitySealVariant = "tiny" | "compact" | "legible";

export interface StreamQualitySealProps {
  /** Stable identifier for the current track/video; upgrades only happen when this changes. */
  trackId: string | null;
  /** Actual stream metadata from the player/store; null hides the seal. */
  signal: StreamQualitySignal | null;
  /**
   * - `tiny`: glossy wax seal only (no sub-8px text; full tier in fast tooltip & aria-label).
   * - `compact`: wax seal + short tier label (for player bottom bars).
   * - `legible`: wax seal + tier label + engine credit (hires/bit-perfect) + actual metrics.
   */
  variant?: StreamQualitySealVariant;
  className?: string;
}

/** Organic hand-stamped 16-lobe wax-seal silhouette centered at (24, 24) in a 48x48 viewBox. */
const WAX_SEAL_PATH =
  "M24 2.2 C26.6 2.2, 28.4 3.5, 30.8 4.1 C33.1 4.7, 35.6 4.4, 37.6 6.1 C39.5 7.7, 39.8 10.2, 41.3 12.1 C42.8 14.0, 44.8 15.6, 45.2 18.0 C45.6 20.5, 44.5 22.4, 44.8 24.8 C45.1 27.2, 46.1 29.4, 45.1 31.8 C44.1 34.1, 41.9 35.0, 40.3 37.0 C38.8 39.0, 38.3 41.5, 36.1 42.9 C33.9 44.3, 31.5 43.8, 29.1 44.7 C26.8 45.5, 25.2 46.2, 22.8 45.8 C20.4 45.4, 18.6 44.2, 16.3 43.7 C14.0 43.2, 11.4 43.3, 9.6 41.6 C7.8 39.9, 7.7 37.3, 6.2 35.4 C4.7 33.4, 2.7 32.0, 2.4 29.5 C2.1 27.1, 3.3 25.0, 3.0 22.6 C2.7 20.2, 1.8 17.9, 2.8 15.6 C3.9 13.3, 6.2 12.4, 7.8 10.4 C9.3 8.5, 9.8 6.0, 12.0 4.7 C14.2 3.4, 16.7 4.0, 19.0 3.2 C21.2 2.4, 22.1 2.2, 24 2.2 Z";

function EmbossedEmblem({ tier, color }: { tier: QualitySealTier; color: string }) {
  switch (tier) {
    case "standard":
      return (
        <g fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18.5 28.5 A7.8 7.8 0 0 1 29.5 28.5" />
          <circle cx="24" cy="22.5" r="2.2" fill={color} stroke="none" />
        </g>
      );
    case "mid":
      return (
        <g fill="none" stroke={color} strokeWidth="2" strokeLinecap="round">
          <path d="M16.5 28.5 A10.5 10.5 0 0 1 31.5 28.5" />
          <path d="M19.5 25 A6.3 6.3 0 0 1 28.5 25" />
          <circle cx="24" cy="21" r="1.7" fill={color} stroke="none" />
        </g>
      );
    case "higher_mid":
      return (
        <g fill="none" stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15.8 29 A11.5 11.5 0 0 1 32.2 29" />
          <path d="M18.6 25.5 A7.6 7.6 0 0 1 29.4 25.5" />
          <path d="M24 16.2 L27.2 20.5 L24 24.4 L20.8 20.5 Z" fill={color} stroke="none" />
        </g>
      );
    case "top_lossy":
      return (
        <g fill={color} stroke="none">
          <path d="M24 14.2 L26.9 21.1 L33.8 24 L26.9 26.9 L24 33.8 L21.1 26.9 L14.2 24 L21.1 21.1 Z" />
        </g>
      );
    case "hires":
      return (
        <g fill="none" stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M16.2 29 L17.6 19.5 L21.4 23 L24 16.2 L26.6 23 L30.4 19.5 L31.8 29 Z" fill={color} fillOpacity="0.22" />
          <line x1="16.5" y1="31.5" x2="31.5" y2="31.5" />
        </g>
      );
    case "bit_perfect":
      return (
        <g fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="24" cy="24" r="9.4" strokeDasharray="2.2 2" />
          <path d="M24 15.8 L26.5 21.5 L32.2 24 L26.5 26.5 L24 32.2 L21.5 26.5 L15.8 24 L21.5 21.5 Z" fill={color} />
        </g>
      );
  }
}

function WaxSealSvg({ tier, sizeClass }: { tier: QualitySealTier; sizeClass: string }) {
  const uid = useId().replace(/:/g, "");
  const { palette } = QUALITY_SEAL_SPECS[tier];
  const bodyGrad = `wax-body-${uid}`;
  const rimGrad = `wax-rim-${uid}`;
  const dishGrad = `wax-dish-${uid}`;
  const sheenGrad = `wax-sheen-${uid}`;

  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${sizeClass}`}
      style={{ filter: "drop-shadow(-1px 1.8px 2px rgba(0, 0, 0, 0.48))" }}
    >
      <defs>
        {/* East / upper-right light source across the domed wax body */}
        <radialGradient id={bodyGrad} cx="70%" cy="24%" r="76%" fx="74%" fy="20%">
          <stop offset="0%" stopColor={palette.specular} />
          <stop offset="28%" stopColor={palette.highlight} />
          <stop offset="68%" stopColor={palette.mid} />
          <stop offset="100%" stopColor={palette.deep} />
        </radialGradient>
        {/* Raised rim bevel lit from upper-right */}
        <linearGradient id={rimGrad} x1="84%" y1="12%" x2="16%" y2="88%">
          <stop offset="0%" stopColor={palette.specular} />
          <stop offset="38%" stopColor={palette.highlight} />
          <stop offset="72%" stopColor={palette.deep} />
          <stop offset="100%" stopColor={palette.rim} />
        </linearGradient>
        {/* Recessed stamped center dish (inverted lighting: shadow upper-right, bounce lower-left) */}
        <linearGradient id={dishGrad} x1="80%" y1="18%" x2="20%" y2="82%">
          <stop offset="0%" stopColor={palette.deep} />
          <stop offset="45%" stopColor={palette.mid} />
          <stop offset="100%" stopColor={palette.highlight} />
        </linearGradient>
        {/* Glossy specular arc on upper-right rim */}
        <linearGradient id={sheenGrad} x1="85%" y1="10%" x2="35%" y2="60%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.82" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Outer organic wax body */}
      <path d={WAX_SEAL_PATH} fill={`url(#${bodyGrad})`} stroke={palette.rim} strokeWidth="1.2" />

      {/* Raised dimensional rim */}
      <circle cx="24" cy="24" r="17.2" fill="none" stroke={`url(#${rimGrad})`} strokeWidth="3.2" />

      {/* Recessed stamped inner dish */}
      <circle cx="24" cy="24" r="14.4" fill={`url(#${dishGrad})`} stroke={palette.rim} strokeOpacity="0.55" strokeWidth="0.9" />

      {/* Embossed emblem: lower-left shadow, upper-right specular bevel, metallic face */}
      <g transform="translate(-0.7, 0.8)" opacity="0.65">
        <EmbossedEmblem tier={tier} color={palette.rim} />
      </g>
      <g transform="translate(0.65, -0.65)" opacity="0.72">
        <EmbossedEmblem tier={tier} color={palette.specular} />
      </g>
      <EmbossedEmblem tier={tier} color={palette.emblem} />

      {/* Upper-right glossy specular crescent */}
      <path
        d="M28.5 7.8 A16.8 16.8 0 0 1 40.2 19.5"
        fill="none"
        stroke={`url(#${sheenGrad})`}
        strokeWidth="2.1"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Per-track honesty hook: steps down live if quality drops, upgrades only when `trackId` changes.
 */
export function useStreamQualitySeal(trackId: string | null, signal: StreamQualitySignal | null): QualitySealTrackerState {
  const ref = useRef<QualitySealTrackerState>(EMPTY_QUALITY_SEAL_TRACKER);
  const next = stepQualitySealTracker(ref.current, trackId, signal);
  ref.current = next;
  return next;
}

export function StreamQualitySeal({
  trackId,
  signal,
  variant = "legible",
  className = "",
}: StreamQualitySealProps) {
  const tracker = useStreamQualitySeal(trackId, signal);
  const tier = tracker.tier;
  if (!signal || !tier) return null;

  const spec = QUALITY_SEAL_SPECS[tier];
  const copy = buildQualitySealCopy(tier, signal, tracker.steppedDown);

  const sizeClass =
    variant === "tiny"
      ? "h-[18px] w-[18px] sm:h-5 sm:w-5"
      : variant === "compact"
        ? "h-5 w-5 sm:h-[22px] sm:w-[22px]"
        : "h-[clamp(24px,2.4vw,32px)] w-[clamp(24px,2.4vw,32px)]";

  return (
    <span
      role="group"
      tabIndex={0}
      aria-label={copy.ariaLabel}
      data-tooltip={copy.tooltipTitle}
      data-tooltip-detail={copy.tooltipDetail || undefined}
      data-quality-tier={tier}
      data-quality-stepped-down={tracker.steppedDown ? "true" : "false"}
      className={`inline-flex shrink-0 select-none items-center gap-1.5 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] ${className}`.trim()}
    >
      <WaxSealSvg tier={tier} sizeClass={sizeClass} />
      {variant === "compact" ? (
        <span
          className="hidden text-[10px] font-semibold leading-none tracking-wide sm:inline"
          style={{ color: spec.palette.text }}
        >
          {spec.shortLabel}
        </span>
      ) : null}
      {variant === "legible" ? (
        <span className="flex flex-col leading-tight">
          <span className="flex flex-wrap items-baseline gap-1.5">
            <span className="text-[11px] font-semibold tracking-wide" style={{ color: spec.palette.text }}>
              {spec.shortLabel}
            </span>
            {tier === "bit_perfect" && copy.metrics ? (
              <span className="text-[10px] font-medium text-on-surface-variant">{copy.metrics}</span>
            ) : null}
          </span>
          {copy.credit ? (
            <span className="text-[10px] font-medium text-on-surface-variant">{copy.credit}</span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Connected wax seal for the music player surfaces (Now Playing, full-bleed lyrics,
 * Classic dock, Pill dock). Reads actual streamFormat & nativeState from useMusicPlayerStore.
 */
export function MusicStreamQualitySeal({
  variant = "legible",
  className = "",
}: {
  variant?: StreamQualitySealVariant;
  className?: string;
}) {
  const currentTrack = useMusicPlayerStore((s) => s.currentTrack);
  const format = useMusicPlayerStore((s) => s.streamFormat);
  const nativeState = useMusicPlayerStore((s) => s.nativeState);

  const trackId = currentTrack?.videoId ?? currentTrack?.id ?? null;

  const signal = useMemo<StreamQualitySignal | null>(() => {
    if (!format) return null;
    const isLocal = isLocalMediaId(trackId);
    const lossySource = !isLocal || !isLosslessMimeType(format.mimeType);
    const bitPerfect = nativeState.engaged && activeOutputEngine().capabilities().bitPerfect;
    return {
      mimeType: format.mimeType,
      bitrate: format.bitrate,
      sampleRate: format.sampleRate,
      bitDepth: nativeState.engaged ? nativeState.format?.valid_bits ?? null : null,
      bitPerfect,
      lossySource,
      // Step E: the brain's measurement of this track's audio, present
      // only while the native path is carrying it (the Rust service
      // resets per track and the state clears on close).
      measured:
        nativeState.engaged && nativeState.measuredQuality
          ? {
              spectralCeilingHz: nativeState.measuredQuality.spectralCeilingHz,
              lossyOrigin: nativeState.measuredQuality.lossyOrigin,
              confidence: nativeState.measuredQuality.confidence,
            }
          : null,
    };
  }, [format, nativeState, trackId]);

  return <StreamQualitySeal trackId={trackId} signal={signal} variant={variant} className={className} />;
}
