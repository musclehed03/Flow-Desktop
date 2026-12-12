import { ExternalLink } from "lucide-react";
import { getString } from "../../lib/i18n/index";
import { openExternalOrOfferCopy } from "../../lib/openExternal";
import { SETTINGS } from "../../lib/settings/schema";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";

export const SKY_OF_SOUND_URL = "https://skyofsound.com";

/** Inline DDT-drawn star-map glyph; no external image fetches, high-contrast and grayscale safe. */
export function StarMapGlyph() {
  return (
    <div className="flex h-20 w-28 shrink-0 items-center justify-center rounded-lg border-2 border-outline-variant bg-surface-container-highest text-on-surface">
      <svg
        viewBox="0 0 112 80"
        className="h-full w-full"
        role="img"
        aria-label={getString("home_sky_of_sound_art_alt")}
      >
        {/* Solid constellation links between primary genre clusters */}
        <g stroke="currentColor" strokeWidth="1.25" strokeOpacity="0.55" fill="none">
          <line x1="22" y1="54" x2="46" y2="30" />
          <line x1="46" y1="30" x2="74" y2="22" />
          <line x1="46" y1="30" x2="66" y2="52" />
          <line x1="74" y1="22" x2="92" y2="42" />
          <line x1="66" y1="52" x2="92" y2="42" />
          <line x1="22" y1="54" x2="66" y2="52" />
        </g>
        {/* Dashed overlap links for monochrome-safe distinction */}
        <g stroke="currentColor" strokeWidth="1" strokeDasharray="3 3" strokeOpacity="0.45" fill="none">
          <line x1="18" y1="24" x2="46" y2="30" />
          <line x1="74" y1="22" x2="66" y2="52" />
          <line x1="42" y1="66" x2="66" y2="52" />
        </g>
        {/* Minor genre stars */}
        <g fill="currentColor" fillOpacity="0.7">
          <circle cx="14" cy="40" r="1.4" />
          <circle cx="32" cy="18" r="1.5" />
          <circle cx="58" cy="14" r="1.4" />
          <circle cx="88" cy="16" r="1.5" />
          <circle cx="98" cy="28" r="1.3" />
          <circle cx="82" cy="64" r="1.5" />
          <circle cx="42" cy="66" r="2" />
          <circle cx="18" cy="24" r="2.2" />
        </g>
        {/* Primary genre hubs */}
        <g fill="currentColor">
          <circle cx="22" cy="54" r="3" />
          <circle cx="74" cy="22" r="3.4" />
          <circle cx="66" cy="52" r="3" />
          <circle cx="92" cy="42" r="2.6" />
        </g>
        {/* Highlighted central cluster with outer ring */}
        <g className="text-primary">
          <circle cx="46" cy="30" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="46" cy="30" r="3.8" fill="currentColor" />
        </g>
      </svg>
    </div>
  );
}

/** Static in-flow Home Discover shelf linking out to Sky of Sound in the default browser. */
export function SkyOfSoundDiscoverShelf() {
  const enabled = useAppSettingsStore(
    (state) => state.values[SETTINGS.HOME_SKY_OF_SOUND_ENABLED] !== "false",
  );
  if (!enabled) return null;

  return (
    <section
      aria-label={getString("home_sky_of_sound_section_title")}
      className="flex flex-col gap-3 border-b border-chrome-zinc-900 py-4 last:border-0"
    >
      <h2 dir="auto" className="text-lg font-bold tracking-tight text-chrome-zinc-100">
        {getString("home_sky_of_sound_section_title")}
      </h2>
      <button
        type="button"
        onClick={() => void openExternalOrOfferCopy(SKY_OF_SOUND_URL)}
        aria-label={getString("home_sky_of_sound_open_label")}
        data-tooltip={getString("home_sky_of_sound_title")}
        data-tooltip-detail={getString("home_sky_of_sound_tooltip")}
        className="flex w-full max-w-2xl flex-col gap-4 rounded-xl border-2 border-outline-variant bg-surface-container p-4 text-start text-on-surface sm:flex-row sm:items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
      >
        <StarMapGlyph />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 dir="auto" className="text-base font-bold leading-snug text-on-surface">
              {getString("home_sky_of_sound_title")}
            </h3>
            <span className="inline-flex items-center gap-1 rounded border border-outline-variant bg-surface-container-highest px-2 py-0.5 text-xs font-medium text-on-surface-variant">
              <ExternalLink size={12} aria-hidden="true" />
              {getString("home_sky_of_sound_external_badge")}
            </span>
          </div>
          <p dir="auto" className="text-sm leading-snug text-on-surface">
            {getString("home_sky_of_sound_subtitle")}
          </p>
          <p dir="auto" className="text-xs leading-snug text-on-surface-variant">
            {getString("home_sky_of_sound_credit")}
          </p>
        </div>
      </button>
    </section>
  );
}
