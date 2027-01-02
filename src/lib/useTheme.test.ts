import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./i18n";
import { ThemeController } from "./useTheme";
import { COLOR_BLIND_PALETTE_IDS, COLOR_BLIND_PALETTES } from "./colorBlindPalettes";
import { SETTINGS } from "./settings/schema";
import { useAppSettingsStore } from "../store/useAppSettingsStore";
import { BOOT_THEME_KEY } from "./profiles/bootTheme";
import { profileStorage } from "./storage/profileStorage";
import { SensorySettings } from "../components/accessibility/SensorySettings";

// Settings writes land in the store optimistically and roll back when the DB
// write fails; a resolving DB keeps these tests about the theme logic only.
vi.mock("./api/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api/db")>()),
  getSetting: vi.fn().mockResolvedValue(null),
  setSetting: vi.fn().mockResolvedValue(undefined),
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const originalState = useAppSettingsStore.getState();

function setSettings(values: Record<string, string>) {
  useAppSettingsStore.setState({
    values: { ...originalState.values, ...values },
    loaded: true,
  });
}

async function mount(element: React.ReactElement): Promise<{ root: Root; host: HTMLDivElement }> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  return { root, host };
}

afterEach(() => {
  useAppSettingsStore.setState({ values: originalState.values, loaded: originalState.loaded });
  delete document.documentElement.dataset.colorBlindPalette;
  delete document.documentElement.dataset.themeVariant;
  document.documentElement.style.colorScheme = "";
  profileStorage.removeItem(BOOT_THEME_KEY);
});

describe("ThemeController typed palettes", () => {
  it("applies every palette in the variant the user picked — variant in, variant out", async () => {
    const { root, host } = await mount(createElement(ThemeController));
    try {
      for (const id of COLOR_BLIND_PALETTE_IDS) {
        for (const variant of ["dark", "light"] as const) {
          await act(async () => setSettings({
            [SETTINGS.COLOR_BLIND_ENABLED]: "true",
            [SETTINGS.COLOR_BLIND_PALETTE]: id,
            [SETTINGS.THEME_VARIANT]: variant,
            [SETTINGS.THEME_FOLLOW_SYSTEM]: "false",
          }));
          const rootEl = document.documentElement;
          expect(rootEl.dataset.themeVariant, `${id}/${variant}: dataset variant`).toBe(variant);
          expect(rootEl.style.colorScheme, `${id}/${variant}: colorScheme`).toBe(variant);
          expect(rootEl.dataset.colorBlindPalette, `${id}/${variant}: dataset palette`).toBe(id);
          expect(rootEl.style.getPropertyValue("--color-background-val"), `${id}/${variant}: background`)
            .toBe(COLOR_BLIND_PALETTES[id][variant].background);
          expect(rootEl.style.getPropertyValue("--color-primary"), `${id}/${variant}: primary`)
            .toBe(COLOR_BLIND_PALETTES[id][variant].primary);
        }
      }
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("keeps a dark-mode achromatopsia user on the charcoal set, not the white-out", async () => {
    const { root, host } = await mount(createElement(ThemeController));
    try {
      await act(async () => setSettings({
        [SETTINGS.COLOR_BLIND_ENABLED]: "true",
        [SETTINGS.COLOR_BLIND_PALETTE]: "achromatopsia",
        [SETTINGS.THEME_VARIANT]: "dark",
        [SETTINGS.THEME_FOLLOW_SYSTEM]: "false",
      }));
      const rootEl = document.documentElement;
      expect(rootEl.dataset.themeVariant).toBe("dark");
      expect(rootEl.style.colorScheme).toBe("dark");
      expect(rootEl.style.getPropertyValue("--color-background-val")).toBe("#0a0a0a");
      expect(rootEl.style.getPropertyValue("--color-on-surface-val")).toBe("#ffffff");

      await act(async () => setSettings({
        [SETTINGS.COLOR_BLIND_ENABLED]: "true",
        [SETTINGS.COLOR_BLIND_PALETTE]: "achromatopsia",
        [SETTINGS.THEME_VARIANT]: "light",
        [SETTINGS.THEME_FOLLOW_SYSTEM]: "false",
      }));
      expect(rootEl.dataset.themeVariant).toBe("light");
      expect(rootEl.style.colorScheme).toBe("light");
      expect(rootEl.style.getPropertyValue("--color-background-val")).toBe("#ffffff");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("saves the boot snapshot with the palette colors in the user's variant, so first paint matches", async () => {
    const { root, host } = await mount(createElement(ThemeController));
    try {
      await act(async () => setSettings({
        [SETTINGS.COLOR_BLIND_ENABLED]: "true",
        [SETTINGS.COLOR_BLIND_PALETTE]: "achromatopsia",
        [SETTINGS.THEME_VARIANT]: "dark",
        [SETTINGS.THEME_FOLLOW_SYSTEM]: "false",
      }));
      const darkSnapshot = JSON.parse(profileStorage.getItem(BOOT_THEME_KEY)!) as {
        variant: string;
        variables: Record<string, string>;
      };
      expect(darkSnapshot.variant).toBe("dark");
      expect(darkSnapshot.variables["--color-background-val"]).toBe("#0a0a0a");

      await act(async () => setSettings({
        [SETTINGS.COLOR_BLIND_ENABLED]: "true",
        [SETTINGS.COLOR_BLIND_PALETTE]: "achromatopsia",
        [SETTINGS.THEME_VARIANT]: "light",
        [SETTINGS.THEME_FOLLOW_SYSTEM]: "false",
      }));
      const lightSnapshot = JSON.parse(profileStorage.getItem(BOOT_THEME_KEY)!) as {
        variant: string;
        variables: Record<string, string>;
      };
      expect(lightSnapshot.variant).toBe("light");
      expect(lightSnapshot.variables["--color-background-val"]).toBe("#ffffff");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});

describe("SensorySettings palette picker", () => {
  it("choosing achromatopsia does not touch the light/dark setting", async () => {
    setSettings({
      [SETTINGS.COLOR_BLIND_ENABLED]: "true",
      [SETTINGS.COLOR_BLIND_PALETTE]: "deuteranomaly",
      [SETTINGS.THEME_VARIANT]: "dark",
    });
    const { root, host } = await mount(createElement(SensorySettings));
    try {
      const select = host.querySelector<HTMLSelectElement>("#colorblind-palette");
      expect(select).not.toBeNull();
      const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
      await act(async () => {
        setValue.call(select, "achromatopsia");
        select!.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const values = useAppSettingsStore.getState().values;
      expect(values[SETTINGS.COLOR_BLIND_PALETTE]).toBe("achromatopsia");
      expect(values[SETTINGS.THEME_VARIANT]).toBe("dark");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
