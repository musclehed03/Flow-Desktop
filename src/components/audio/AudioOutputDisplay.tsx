import { Bluetooth, Headphones, HelpCircle, Layers, Monitor, Speaker } from "lucide-react";

import {
  buildAudioOutputCopy,
  useAudioOutputSink,
  type AudioOutputInfo,
  type AudioOutputKind,
} from "../../lib/audio/audioOutput";

export type AudioOutputDisplayVariant = "compact" | "full";
export type AudioOutputDisplayTone = "dark" | "surface";

export interface AudioOutputDisplayProps {
  /** Compact inline pill near volume controls, or full display row inside the volume popover. */
  variant?: AudioOutputDisplayVariant;
  /** Visual surface context; strictly grayscale in both tones. */
  tone?: AudioOutputDisplayTone;
  /** Optional playback state value to trigger an immediate sink refresh when streams start/stop. */
  refreshTrigger?: unknown;
  /** Optional explicit snapshot (primarily for deterministic rendering/tests). */
  info?: AudioOutputInfo;
  className?: string;
}

function OutputKindIcon({ kind, className }: { kind: AudioOutputKind; className: string }) {
  switch (kind) {
    case "bluetooth":
      return <Bluetooth aria-hidden="true" className={className} />;
    case "headphones":
      return <Headphones aria-hidden="true" className={className} />;
    case "hdmi":
      return <Monitor aria-hidden="true" className={className} />;
    case "virtual":
      return <Layers aria-hidden="true" className={className} />;
    case "speaker":
      return <Speaker aria-hidden="true" className={className} />;
    case "unknown":
      return <HelpCircle aria-hidden="true" className={className} />;
  }
}

const BORDER_STYLE_CLASS: Record<"solid" | "dashed" | "dotted", string> = {
  solid: "border-solid",
  dashed: "border-dashed",
  dotted: "border-dotted",
};

/**
 * Display-only audio output sink readout placed near volume controls.
 *
 * - Strictly display-only (not a button, no click handler, no dead affordance).
 * - Pure grayscale with non-color cues: distinct border line style (solid = live
 *   stream, dashed = default sink, dotted = unknown), distinct device icon,
 *   explicit text label, and fast hover/keyboard tooltip via GlobalTooltip.
 */
export function AudioOutputDisplay({
  variant = "compact",
  tone = "dark",
  refreshTrigger,
  info: explicitInfo,
  className = "",
}: AudioOutputDisplayProps) {
  const polledInfo = useAudioOutputSink(refreshTrigger, !explicitInfo);
  const info = explicitInfo ?? polledInfo;
  const copy = buildAudioOutputCopy(info);

  const borderLine = BORDER_STYLE_CLASS[copy.borderStyle];
  const toneClasses =
    tone === "surface"
      ? "border-outline-variant bg-surface-container-high text-on-surface"
      : "border-chrome-neutral-400/60 bg-chrome-black/35 text-chrome-neutral-100";
  const tagToneClasses =
    tone === "surface"
      ? "border-outline-variant text-on-surface-variant"
      : "border-chrome-neutral-400/50 text-chrome-neutral-300";

  if (variant === "full") {
    return (
      <div
        role="status"
        tabIndex={0}
        aria-label={copy.ariaLabel}
        data-audio-output-display="true"
        data-audio-output-source={info.source}
        data-audio-output-kind={info.kind}
        data-tooltip={copy.tooltipTitle}
        data-tooltip-detail={copy.tooltipDetail}
        className={`flex w-full min-w-0 select-none items-center justify-between gap-2 rounded-xl border ${borderLine} px-2.5 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-current ${toneClasses} ${className}`.trim()}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <OutputKindIcon kind={info.kind} className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate font-medium">{copy.displayLabel}</span>
        </span>
        <span
          className={`shrink-0 rounded border ${borderLine} px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide ${tagToneClasses}`}
        >
          {copy.sourceTag}
        </span>
      </div>
    );
  }

  return (
    <span
      role="status"
      tabIndex={0}
      aria-label={copy.ariaLabel}
      data-audio-output-display="true"
      data-audio-output-source={info.source}
      data-audio-output-kind={info.kind}
      data-tooltip={copy.tooltipTitle}
      data-tooltip-detail={copy.tooltipDetail}
      className={`inline-flex max-w-[11rem] min-w-0 shrink select-none items-center gap-1.5 rounded-full border ${borderLine} px-2 py-0.5 text-[11px] font-medium leading-tight outline-none focus-visible:ring-2 focus-visible:ring-current ${toneClasses} ${className}`.trim()}
    >
      <OutputKindIcon kind={info.kind} className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{copy.displayLabel}</span>
    </span>
  );
}
