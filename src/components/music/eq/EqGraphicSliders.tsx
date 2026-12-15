import { useRef, type KeyboardEvent } from "react";

import { GraphicEq, roundTo } from "../../../lib/audio/eq/limits";
import type { EqBand } from "../../../lib/audio/eq/models";
import { getString } from "../../../lib/i18n/index";
import { formatDb, formatFrequency } from "./eqFormat";
import { EqValueControl } from "./EqValueControl";

export interface EqGraphicSlidersProps {
  bands: readonly EqBand[];
  selected?: number | null;
  disabled?: boolean;
  onSelect?: (index: number) => void;
  onChange: (index: number, gain: number) => void;
}

const BIG_STEP_DB = 3;
const FOCUSABLE = 'input:not([disabled]), button:not([disabled]), [role="slider"]';
const clampGain = (value: number) =>
  roundTo(Math.max(-GraphicEq.MAX_GAIN, Math.min(GraphicEq.MAX_GAIN, value)), GraphicEq.STEP);

/** Thirty-one ISO 1/3-octave graphic bands, ±15 dB in half-dB steps, one input mode at a time. */
export function EqGraphicSliders({ bands, selected = null, disabled, onSelect, onChange }: EqGraphicSlidersProps) {
  const cellRefs = useRef<(HTMLDivElement | null)[]>([]);

  const focusBand = (index: number) => {
    const clamped = Math.max(0, Math.min(bands.length - 1, index));
    const cell = cellRefs.current[clamped];
    if (!cell) return;
    cell.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    const control = cell.querySelector<HTMLElement>(FOCUSABLE);
    control?.focus();
    onSelect?.(clamped);
  };

  const onBandKeyDown = (index: number, band: EqBand, event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const isTextInput = target instanceof HTMLInputElement && target.type === "text";

    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && (!isTextInput || event.altKey || event.ctrlKey)) {
      event.preventDefault();
      focusBand(index + (event.key === "ArrowRight" ? 1 : -1));
      return;
    }

    if ((event.key === "Home" || event.key === "End") && !isTextInput) {
      event.preventDefault();
      focusBand(event.key === "Home" ? 0 : bands.length - 1);
      return;
    }

    if ((event.key === "ArrowUp" || event.key === "ArrowDown") && isTextInput) {
      event.preventDefault();
      const delta = (event.shiftKey ? BIG_STEP_DB : GraphicEq.STEP) * (event.key === "ArrowUp" ? 1 : -1);
      onChange(index, clampGain(band.gain + delta));
      return;
    }

    if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      const delta = BIG_STEP_DB * (event.key === "PageUp" ? 1 : -1);
      onChange(index, clampGain(band.gain + delta));
      return;
    }

    if ((event.key === "0" || event.key === "Delete" || event.key === "Backspace") && !isTextInput) {
      event.preventDefault();
      onChange(index, 0);
    }
  };

  return (
    <div
      role="group"
      aria-label={getString("eq_graphic_group_label")}
      className={`eq-graphic-strip flex items-end gap-1.5 overflow-x-auto pb-2 ${disabled ? "pointer-events-none opacity-40" : ""}`}
    >
      {bands.map((band, i) => {
        const freqLabel = formatFrequency(band.frequency);
        const active = band.gain !== 0;
        const direction = band.gain > 0 ? "boost" : band.gain < 0 ? "cut" : "flat";
        const isSelected = i === selected;
        return (
          <div
            key={band.frequency}
            ref={(el) => {
              cellRefs.current[i] = el;
            }}
            data-eq-band-index={i}
            data-eq-active={active ? "true" : "false"}
            data-eq-direction={direction}
            data-eq-selected={isSelected ? "true" : "false"}
            data-tooltip-detail={getString("eq_graphic_band_detail")}
            onFocusCapture={() => onSelect?.(i)}
            onKeyDown={(event) => onBandKeyDown(i, band, event)}
            className={`eq-graphic-band flex shrink-0 flex-col items-center gap-1.5 rounded-lg border px-1.5 py-2 transition-colors duration-150 ${
              isSelected
                ? "border-primary bg-surface-container-high"
                : active
                  ? "border-chrome-neutral-600 bg-surface-container-low"
                  : "border-chrome-neutral-800/80 bg-transparent"
            }`}
          >
            <span
              className={`font-mono text-[10px] tabular-nums ${
                active ? "font-semibold text-chrome-neutral-100" : "text-chrome-neutral-500"
              }`}
              aria-hidden="true"
            >
              {formatDb(band.gain)}
            </span>
            <EqValueControl
              orientation="vertical"
              value={band.gain}
              min={-GraphicEq.MAX_GAIN}
              max={GraphicEq.MAX_GAIN}
              step={GraphicEq.STEP}
              decimals={2}
              unit={getString("eq_unit_db")}
              ariaLabel={getString("eq_band_label", freqLabel)}
              disabled={disabled}
              onCommit={(gain) => onChange(i, gain)}
            />
            <span
              className={`font-mono text-[10px] tabular-nums ${
                active || isSelected ? "font-semibold text-chrome-neutral-200" : "text-chrome-neutral-500"
              }`}
            >
              {freqLabel}
            </span>
          </div>
        );
      })}
    </div>
  );
}
