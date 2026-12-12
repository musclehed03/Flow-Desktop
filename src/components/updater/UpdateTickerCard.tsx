import { ArrowUpCircle, Download, X } from "lucide-react";
import { getString } from "../../lib/i18n/index";
import { useUpdaterStore } from "../../store/useUpdaterStore";

/**
 * Slim in-flow update ticker card mounted in reserved layout space (never fixed
 * or floating over content). Uses a pink pinstripe accent, icon + text for
 * grayscale safety, fast GlobalTooltip attributes, keyboard focusable controls,
 * and static Safe Motion layout (no marquee/scrolling animation).
 */
export function UpdateTickerCard() {
  const phase = useUpdaterStore((s) => s.phase);
  const latestVersion = useUpdaterStore((s) => s.latestVersion);
  const updateNotifications = useUpdaterStore((s) => s.updateNotifications);
  const dismissedBannerVersion = useUpdaterStore((s) => s.dismissedBannerVersion);
  const skippedVersion = useUpdaterStore((s) => s.skippedVersion);
  const openDialog = useUpdaterStore((s) => s.openDialog);
  const dismissBanner = useUpdaterStore((s) => s.dismissBanner);

  const hasUpdate = (phase === "available" || phase === "manual") && Boolean(latestVersion);
  if (
    !updateNotifications
    || !hasUpdate
    || !latestVersion
    || dismissedBannerVersion === latestVersion
    || skippedVersion === latestVersion
  ) {
    return null;
  }

  const displayVersion = latestVersion.replace(/^v/i, "");
  const availableLabel = getString("updater_ticker_available", displayVersion);
  const actionLabel = getString("updater_ticker_action");
  const actionTooltip = getString("updater_ticker_action_tooltip", displayVersion);
  const dismissLabel = getString("updater_ticker_dismiss");
  const dismissTooltip = getString("updater_ticker_dismiss_tooltip", displayVersion);

  return (
    <div
      role="region"
      aria-label={getString("updater_ticker_region")}
      data-update-ticker=""
      className="shrink-0 px-3 pt-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--dd-pink,var(--color-primary))] border-s-4 border-s-[var(--dd-pink,var(--color-primary))] bg-surface-container-high px-3.5 py-2 text-sm text-on-surface">
        <div className="flex min-w-0 items-center gap-2" aria-live="polite">
          <ArrowUpCircle className="h-4 w-4 shrink-0 text-on-surface" aria-hidden="true" />
          <span className="font-semibold text-on-surface">{availableLabel}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            data-update-ticker-action=""
            data-tooltip={actionTooltip}
            onClick={openDialog}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-outline-variant bg-surface-container px-2.5 py-1 text-xs font-semibold text-on-surface hover:bg-surface-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--dd-pink,var(--color-primary))] focus-visible:ring-offset-1"
          >
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{actionLabel}</span>
          </button>
          <button
            type="button"
            data-update-ticker-dismiss=""
            aria-label={dismissLabel}
            data-tooltip={dismissTooltip}
            onClick={() => void dismissBanner()}
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-transparent text-on-surface hover:border-outline-variant hover:bg-surface-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--dd-pink,var(--color-primary))] focus-visible:ring-offset-1"
          >
            <X className="h-4 w-4 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
