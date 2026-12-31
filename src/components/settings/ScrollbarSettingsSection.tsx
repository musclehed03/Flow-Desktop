import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { getString, type StringKey } from "../../lib/i18n/index";
import {
  SCROLLBAR_DRAG_SPEED,
  SCROLLBAR_NESTED_WIDTH_MAX,
  SCROLLBAR_NESTED_WIDTH_MIN,
  SCROLLBAR_STYLES,
  SCROLLBAR_WIDTH_MAX,
  SCROLLBAR_WIDTH_MIN,
  useScrollbarSettings,
  type ScrollbarStyle,
} from "../../lib/scrollbars";
import { DeviantScrollbar, type ScrollbarLiveMetrics } from "../ui/DeviantScrollbar";
import { ToggleSwitch } from "../ui/ToggleSwitch";
import { SettingItem } from "./SettingItem";
import { SettingsGroup } from "./SettingsGroup";

const PREVIEW_ROWS = Array.from({ length: 14 }, (_, index) => index + 1);
const PREVIEW_COLS = Array.from({ length: 6 }, (_, index) => index + 1);

const STYLE_LABELS: Record<ScrollbarStyle, StringKey> = {
  "deviant-pink": "settings_scrollbar_style_deviant_pink",
  native: "settings_scrollbar_style_native",
  hidden: "settings_scrollbar_style_hidden",
};

const EMPTY_METRICS: ScrollbarLiveMetrics = {
  scrollPos: 0,
  maxScroll: 0,
  percent: 0,
  scrollable: false,
};

export function ScrollbarSettingsSection() {
  const { enabled, effectiveStyle, width, nestedWidth, setEnabled, setStyle, setWidth, setNestedWidth } =
    useScrollbarSettings();
  const previewRef = useRef<HTMLDivElement>(null);
  const nestedPreviewRef = useRef<HTMLDivElement>(null);
  const [vMetrics, setVMetrics] = useState<ScrollbarLiveMetrics>(EMPTY_METRICS);
  const [hMetrics, setHMetrics] = useState<ScrollbarLiveMetrics>(EMPTY_METRICS);

  // Keep the readout live in native and hidden modes too (when DeviantScrollbar is unmounted).
  useEffect(() => {
    if (effectiveStyle === "deviant-pink") return;
    const el = previewRef.current;
    if (!el) return;
    const update = () => {
      const maxV = Math.max(0, el.scrollHeight - el.clientHeight);
      const maxH = Math.max(0, el.scrollWidth - el.clientWidth);
      setVMetrics({
        scrollPos: Math.round(el.scrollTop),
        maxScroll: Math.round(maxV),
        percent: maxV > 0 ? Math.round((el.scrollTop / maxV) * 100) : 0,
        scrollable: maxV > 1,
      });
      setHMetrics({
        scrollPos: Math.round(el.scrollLeft),
        maxScroll: Math.round(maxH),
        percent: maxH > 0 ? Math.round((el.scrollLeft / maxH) * 100) : 0,
        scrollable: maxH > 1,
      });
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    return () => el.removeEventListener("scroll", update);
  }, [effectiveStyle]);

  const activeStyleLabel = getString(STYLE_LABELS[effectiveStyle]);
  const isDeviantPink = effectiveStyle === "deviant-pink";

  return (
    <div className="mt-8" data-scrollbar-settings-section="true">
      <SettingsGroup title={getString("settings_scrollbar_section")}>
        <SettingItem
          title={getString("settings_show_scrollbars")}
          description={getString("settings_show_scrollbars_desc")}
        >
          <ToggleSwitch
            checked={enabled}
            onChange={setEnabled}
            label={getString("settings_show_scrollbars")}
          />
        </SettingItem>

        <SettingItem
          title={getString("settings_scrollbar_style")}
          description={getString("settings_scrollbar_style_desc")}
        >
          <div className="flex flex-wrap gap-2" role="group" aria-label={getString("settings_scrollbar_style")}>
            {SCROLLBAR_STYLES.map((option) => {
              const selected = effectiveStyle === option;
              const label = getString(STYLE_LABELS[option]);
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={selected}
                  data-scrollbar-style-option={option}
                  data-tooltip={label}
                  data-tooltip-detail={getString("settings_scrollbar_style_desc")}
                  onClick={() => setStyle(option)}
                  className={`inline-flex items-center gap-1.5 rounded-full border-2 px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                    selected
                      ? "border-[var(--color-primary)] bg-surface-container-highest text-on-surface"
                      : "border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  {selected && <Check size={14} aria-hidden="true" />}
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </SettingItem>

        <SettingItem
          title={getString("settings_scrollbar_width")}
          description={getString("settings_scrollbar_width_desc")}
        >
          <div className="flex items-center gap-3">
            <input
              id="scrollbar-width-slider"
              type="range"
              min={SCROLLBAR_WIDTH_MIN}
              max={SCROLLBAR_WIDTH_MAX}
              step={1}
              value={width}
              aria-label={getString("settings_scrollbar_width")}
              aria-valuemin={SCROLLBAR_WIDTH_MIN}
              aria-valuemax={SCROLLBAR_WIDTH_MAX}
              aria-valuenow={width}
              aria-valuetext={`${width} px`}
              data-tooltip={`${getString("settings_scrollbar_width")}: ${width} px`}
              data-tooltip-detail={getString("settings_scrollbar_width_desc")}
              onChange={(event) => setWidth(Number(event.target.value))}
              className="w-40 accent-[var(--color-primary)] cursor-pointer"
            />
            <span
              data-scrollbar-width-readout="true"
              className="min-w-[3.5rem] rounded-md border border-outline-variant bg-surface-container-high px-2 py-1 text-center font-mono text-xs font-semibold text-on-surface"
            >
              {width} px
            </span>
          </div>
        </SettingItem>

        <SettingItem
          title={getString("settings_scrollbar_nested_width")}
          description={getString("settings_scrollbar_nested_width_desc")}
        >
          <div className="flex items-center gap-3">
            <input
              id="scrollbar-nested-width-slider"
              type="range"
              min={SCROLLBAR_NESTED_WIDTH_MIN}
              max={SCROLLBAR_NESTED_WIDTH_MAX}
              step={1}
              value={nestedWidth}
              aria-label={getString("settings_scrollbar_nested_width")}
              aria-valuemin={SCROLLBAR_NESTED_WIDTH_MIN}
              aria-valuemax={SCROLLBAR_NESTED_WIDTH_MAX}
              aria-valuenow={nestedWidth}
              aria-valuetext={`${nestedWidth} px`}
              data-tooltip={`${getString("settings_scrollbar_nested_width")}: ${nestedWidth} px`}
              data-tooltip-detail={getString("settings_scrollbar_nested_width_desc")}
              onChange={(event) => setNestedWidth(Number(event.target.value))}
              className="w-40 accent-[var(--color-primary)] cursor-pointer"
            />
            <span
              data-scrollbar-nested-width-readout="true"
              className="min-w-[3.5rem] rounded-md border border-outline-variant bg-surface-container-high px-2 py-1 text-center font-mono text-xs font-semibold text-on-surface"
            >
              {nestedWidth} px
            </span>
          </div>
        </SettingItem>

        <div className="p-4" data-scrollbar-live-preview="true">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-on-surface">
                {getString("settings_scrollbar_preview_title")}
              </h3>
              <p className="mt-0.5 text-xs text-on-surface-variant">
                {getString("settings_scrollbar_preview_desc")}
              </p>
            </div>
            <div
              role="status"
              aria-live="polite"
              data-scrollbar-preview-readout="true"
              className="flex flex-wrap items-center gap-2 rounded-lg border border-outline-variant bg-surface-container-high px-2.5 py-1.5 font-mono text-xs text-on-surface"
            >
              <span>{activeStyleLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{width} px</span>
              {isDeviantPink && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{SCROLLBAR_DRAG_SPEED}× drag</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>V {vMetrics.percent}%</span>
              <span aria-hidden="true">·</span>
              <span>H {hMetrics.percent}%</span>
            </div>
          </div>

          <div className="mt-3 flex flex-col overflow-hidden rounded-xl border-2 border-outline-variant bg-surface-container-low">
            <div className="flex h-56 min-h-0">
              <div
                ref={previewRef}
                id="scrollbar-live-preview-viewport"
                tabIndex={0}
                aria-label={getString("settings_scrollbar_preview_title")}
                className={`min-w-0 flex-1 overflow-auto p-3 ${isDeviantPink ? "deviant-scrollbar-managed" : ""}`}
              >
                <div className="flex min-w-[780px] flex-col gap-2">
                  {PREVIEW_ROWS.map((row) => (
                    <div
                      key={row}
                      className="flex items-center gap-2 rounded-lg border border-outline-soft bg-surface-container px-3 py-2 text-xs text-on-surface"
                    >
                      <span className="inline-flex min-w-[4.5rem] shrink-0 font-mono font-semibold text-[var(--color-primary)]">
                        Row {String(row).padStart(2, "0")}
                      </span>
                      {PREVIEW_COLS.map((col) => (
                        <span
                          key={col}
                          className="shrink-0 rounded border border-outline-soft bg-surface-container-high px-2 py-0.5 text-on-surface-variant"
                        >
                          Track {row}.{col}
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
              </div>

              <DeviantScrollbar
                targetRef={previewRef}
                orientation="vertical"
                styleOverride={effectiveStyle}
                widthOverride={width}
                controlsId="scrollbar-live-preview-viewport"
                reserveGutter
                onMetricsChange={setVMetrics}
              />
            </div>

            {isDeviantPink && (
              <div className="flex shrink-0">
                <div className="min-w-0 flex-1">
                  <DeviantScrollbar
                    targetRef={previewRef}
                    orientation="horizontal"
                    styleOverride={effectiveStyle}
                    widthOverride={width}
                    controlsId="scrollbar-live-preview-viewport"
                    reserveGutter
                    onMetricsChange={setHMetrics}
                  />
                </div>
                <div
                  aria-hidden="true"
                  style={{ width: `${width}px`, height: `${width}px` }}
                  className="shrink-0 border-s-2 border-t-2 border-outline-variant bg-surface-container-high"
                />
              </div>
            )}
          </div>

          <div className="mt-4" data-scrollbar-nested-preview="true">
            <h4 className="text-xs font-semibold text-on-surface">
              {getString("settings_scrollbar_nested_width")}
            </h4>
            <div className="mt-2 flex h-44 w-64 max-w-full overflow-hidden rounded-xl border-2 border-outline-variant bg-surface-container-low">
              <div
                ref={nestedPreviewRef}
                id="scrollbar-nested-preview-viewport"
                tabIndex={0}
                aria-label={getString("settings_scrollbar_nested_width")}
                className={`min-w-0 flex-1 overflow-y-auto p-2 ${isDeviantPink ? "deviant-scrollbar-managed" : ""}`}
              >
                <div className="flex flex-col gap-1">
                  {PREVIEW_ROWS.map((row) => (
                    <div
                      key={row}
                      className="rounded-full bg-surface-container px-3 py-2 text-xs text-on-surface"
                    >
                      Menu {String(row).padStart(2, "0")}
                    </div>
                  ))}
                </div>
              </div>
              <DeviantScrollbar
                targetRef={nestedPreviewRef}
                orientation="vertical"
                size="nested"
                styleOverride={effectiveStyle}
                controlsId="scrollbar-nested-preview-viewport"
                reserveGutter
              />
            </div>
          </div>

          {effectiveStyle === "hidden" && (
            <p className="mt-2 text-xs text-on-surface-variant">
              {getString("settings_scrollbar_preview_hidden_hint")}
            </p>
          )}
          {effectiveStyle === "native" && (
            <p className="mt-2 text-xs text-on-surface-variant">
              {getString("settings_scrollbar_preview_native_hint")}
            </p>
          )}
        </div>
      </SettingsGroup>
    </div>
  );
}
