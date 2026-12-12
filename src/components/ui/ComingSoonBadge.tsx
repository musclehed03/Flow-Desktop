import React from "react";

export interface ComingSoonBadgeProps {
  /** Visible grayscale-safe badge text. */
  label?: string;
  /** Fast GlobalTooltip copy shown on hover/focus (no native title attribute). */
  tooltip?: string;
  /** Optional secondary detail line for GlobalTooltip. */
  tooltipDetail?: string;
  className?: string;
}

const DEFAULT_LABEL = "Coming soon";
const DEFAULT_TOOLTIP = "Coming soon — not available yet";

/**
 * Small "Coming soon" status badge styled with the Dollhouse pink pinstripe
 * token, grayscale-safe label text and border, and GlobalTooltip integration.
 */
export const ComingSoonBadge: React.FC<ComingSoonBadgeProps> = ({
  label = DEFAULT_LABEL,
  tooltip = DEFAULT_TOOLTIP,
  tooltipDetail,
  className = "",
}) => {
  return (
    <span
      tabIndex={0}
      role="note"
      data-coming-soon-badge=""
      data-tooltip={tooltip}
      data-tooltip-detail={tooltipDetail}
      className={`inline-flex items-center rounded-full border border-[var(--dd-pink,var(--color-primary))] bg-surface-container-high px-2 py-0.5 text-[11px] font-semibold leading-none tracking-wide text-on-surface select-none ${className}`.trim()}
    >
      {label}
    </span>
  );
};

export default ComingSoonBadge;
