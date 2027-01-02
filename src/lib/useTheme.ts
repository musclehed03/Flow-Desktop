import { createElement, useEffect, useMemo } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setNativeWindowBackground } from "./nativeWindowAppearance";
import { IS_MACOS_RUNTIME } from "./platform";
import { logToBackend } from "./diagnostics";
import { SETTINGS } from "./settings/schema";
import {
  DEFAULT_THEME,
  isThemeVariant,
  parseCustomThemes,
  resolveTheme,
  resolveThemeChoice,
  themeCssVariables,
  themeRegionGradient,
  type CustomThemeDefinition,
  type ThemeVariant,
} from "./themes";
import { useAppSettingsStore } from "../store/useAppSettingsStore";
import { COLOR_BLIND_PALETTES, resolveColorBlindPalette } from "./colorBlindPalettes";
import { useThemeFileStore } from "../store/useThemeFileStore";
import { THEME_FILE_ID } from "./themeFile";
import { useSystemDarkMode } from "./useSystemDarkMode";
import { useThemeFileSync } from "./useThemeFile";
import { saveBootTheme } from "./profiles/bootTheme";
import { useAppFont } from "./appFont";
import { useScrollbars } from "./scrollbars";

export function useTheme() {
  const pickedThemeId = useAppSettingsStore((state) => state.values[SETTINGS.THEME_ID] ?? "default");
  const variantValue = useAppSettingsStore((state) => state.values[SETTINGS.THEME_VARIANT] ?? "dark");
  const followSystem = useAppSettingsStore((state) => state.values[SETTINGS.THEME_FOLLOW_SYSTEM] === "true");
  const lightThemeId = useAppSettingsStore((state) => state.values[SETTINGS.THEME_LIGHT_ID] ?? "default");
  const darkThemeId = useAppSettingsStore((state) => state.values[SETTINGS.THEME_DARK_ID] ?? "default");
  const darkStyle = useAppSettingsStore((state) => state.values[SETTINGS.THEME_DARK_STYLE] === "amoled" ? "amoled" : "dark");
  const systemDark = useSystemDarkMode();
  const serializedCustomThemes = useAppSettingsStore((state) => state.values[SETTINGS.CUSTOM_THEMES] ?? "[]");
  const setSettingValue = useAppSettingsStore((state) => state.setSettingValue);
  const { themeId, variant: choiceVariant } = resolveThemeChoice({
    themeId: pickedThemeId,
    variant: isThemeVariant(variantValue) ? variantValue : "dark",
    followSystem,
    systemDark,
    lightThemeId,
    darkThemeId,
    darkStyle,
  });
  const fileTheme = useThemeFileStore((state) => (themeId === THEME_FILE_ID ? state.applied : null));
  // The theme file sets its own light or dark, so a shell switching schemes switches Flow too.
  const variant: ThemeVariant = fileTheme?.scheme ?? choiceVariant;
  const customThemes = useMemo(
    () => parseCustomThemes(serializedCustomThemes),
    [serializedCustomThemes],
  );
  const theme = useMemo(
    () => fileTheme?.theme ?? resolveTheme(themeId, customThemes),
    [customThemes, fileTheme, themeId],
  );

  return {
    theme,
    themeId,
    variant,
    customThemes,
    followSystem,
    systemDark,
    // With Follow system on, a palette picked on the page is for the mode the system is in now.
    setTheme: (nextThemeId: string) =>
      setSettingValue(
        followSystem ? (systemDark ? SETTINGS.THEME_DARK_ID : SETTINGS.THEME_LIGHT_ID) : SETTINGS.THEME_ID,
        nextThemeId,
      ),
    setVariant: (nextVariant: ThemeVariant) => setSettingValue(SETTINGS.THEME_VARIANT, nextVariant),
    saveCustomThemes: (themes: CustomThemeDefinition[]) =>
      setSettingValue(SETTINGS.CUSTOM_THEMES, JSON.stringify(themes)),
  };
}

export function ThemeController() {
  const { theme, themeId, variant, followSystem } = useTheme();
  const colorBlindEnabled = useAppSettingsStore((state) => state.values[SETTINGS.COLOR_BLIND_ENABLED] === "true");
  const paletteValue = useAppSettingsStore((state) => state.values[SETTINGS.COLOR_BLIND_PALETTE] ?? "deuteranomaly");
  const settingsLoaded = useAppSettingsStore((state) => state.loaded);
  useThemeFileSync(themeId === THEME_FILE_ID);

  const palette = resolveColorBlindPalette(paletteValue);
  // A typed palette recolors the variant the user picked; it never picks one for them.
  // Every palette ships a light and a dark set, so the chosen variant always applies as-is.
  const colors = colorBlindEnabled
    ? COLOR_BLIND_PALETTES[palette][variant === "light" ? "light" : "dark"]
    : theme.variants[variant] ?? DEFAULT_THEME.variants.dark;

  // Only once settings are in: the schema defaults shown before must not replace the snapshot.
  // The snapshot carries the very colors the effect below applies — palette included — so the
  // first paint after a restart is already the palette in the user's variant, with no flash
  // of the un-paletted theme (or of a variant the user never chose) in between.
  useEffect(() => {
    if (!settingsLoaded) return;
    saveBootTheme(theme.id, colors, variant);
  }, [settingsLoaded, theme.id, colors, variant]);

  useEffect(() => {
    const root = document.documentElement;
    const variables = themeCssVariables(colors, variant);
    const priority = colorBlindEnabled ? "important" : "";
    Object.entries(variables).forEach(([name, value]) => root.style.setProperty(name, value, priority));
    root.style.setProperty("--dd-focus", colors.primary, priority);
    root.style.setProperty("--color-interactive-accent", colors.primary, priority);
    root.dataset.theme = theme.id;
    root.dataset.themeVariant = variant;
    if (colorBlindEnabled) root.dataset.colorBlindPalette = palette;
    else delete root.dataset.colorBlindPalette;
    root.style.colorScheme = variant === "light" ? "light" : "dark";
    const appearance = "appearance" in theme ? theme.appearance : null;
    for (const region of ["frame", "buttons", "containers"] as const) {
      const style = appearance?.regions[region];
      root.dataset[`theme${region[0]!.toUpperCase()}${region.slice(1)}Effect` as keyof DOMStringMap] = style?.effect ?? "off";
      root.dataset[`theme${region[0]!.toUpperCase()}${region.slice(1)}Gradient` as keyof DOMStringMap] = style?.gradient.enabled ? "true" : "false";
      root.dataset[`theme${region[0]!.toUpperCase()}${region.slice(1)}Animation` as keyof DOMStringMap] = style?.gradient.animation ?? "off";
      if (style) {
        root.style.setProperty(`--theme-${region}-gradient`, themeRegionGradient(style));
        root.style.setProperty(`--theme-${region}-animation-seconds`, `${style.gradient.seconds}s`);
      } else {
        root.style.removeProperty(`--theme-${region}-gradient`);
        root.style.removeProperty(`--theme-${region}-animation-seconds`);
      }
    }
    const updateFocus = () => root.classList.toggle("theme-window-inactive", !document.hasFocus());
    updateFocus();
    window.addEventListener("focus", updateFocus);
    window.addEventListener("blur", updateFocus);

    if (!IS_MACOS_RUNTIME) return () => {
      window.removeEventListener("focus", updateFocus);
      window.removeEventListener("blur", updateFocus);
    };
    let disposed = false;
    const appWindow = getCurrentWindow();
    // A window forced to a mode makes the system query report that mode, so Follow system lets go of it.
    void appWindow.setTheme(followSystem ? null : variant === "light" ? "light" : "dark")
      .then(async () => {
        if (!disposed) await setNativeWindowBackground(colors.background);
      })
      .catch((cause) => {
        void logToBackend("warn", "native window appearance failed", { cause: String(cause) });
      });
    return () => {
      disposed = true;
      window.removeEventListener("focus", updateFocus);
      window.removeEventListener("blur", updateFocus);
    };
  }, [colorBlindEnabled, colors, followSystem, palette, theme, variant]);

  useAppFont();
  useScrollbars();

  return createElement("div", { className: "theme-ambient-layer", "aria-hidden": "true" });
}
