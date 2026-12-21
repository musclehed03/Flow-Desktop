import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  stored: {} as Record<string, string>,
  getSetting: vi.fn(),
  setSetting: vi.fn(),
}));
vi.mock("../lib/api/db", () => ({
  getSetting: db.getSetting,
  setSetting: db.setSetting,
}));

import { SETTINGS } from "../lib/settings/schema";
import { getSettingDefinition } from "../lib/settings/values";
import { getSettingValue, useAppSettingsStore } from "./useAppSettingsStore";
import { useSettingsStore } from "./useSettingsStore";

// Each read waits a macrotask, like a real IPC round trip.
const readStored = (key: string) =>
  new Promise((resolve) => setTimeout(() => resolve(db.stored[key] ?? null), 0));

describe("useAppSettingsStore.loadSettings", () => {
  beforeEach(() => {
    db.stored = { [SETTINGS.DISCORD_RPC_MODE]: "music" };
    db.getSetting.mockClear();
    db.setSetting.mockClear();
    db.getSetting.mockImplementation(readStored);
    db.setSetting.mockImplementation(async (key: string, value: string) => {
      db.stored[key] = value;
    });
    useAppSettingsStore.setState({ values: {}, loaded: false, lastError: null, loadFailed: false });
  });

  it("makes a caller that arrives mid-load wait for the stored values", async () => {
    void useAppSettingsStore.getState().loadSettings();
    await useAppSettingsStore.getState().loadSettings();

    expect(getSettingValue(SETTINGS.DISCORD_RPC_MODE)).toBe("music");
  });

  it("reads the database once for overlapping calls and again for a later one", async () => {
    await Promise.all([
      useAppSettingsStore.getState().loadSettings(),
      useAppSettingsStore.getState().loadSettings(),
    ]);
    const readsPerLoad = db.getSetting.mock.calls.length;

    db.stored[SETTINGS.DISCORD_RPC_MODE] = "videos";
    await useAppSettingsStore.getState().loadSettings();

    expect(db.getSetting.mock.calls.length).toBe(readsPerLoad * 2);
    expect(getSettingValue(SETTINGS.DISCORD_RPC_MODE)).toBe("videos");
  });

  it("gives the startup settings load the stored Discord mode", async () => {
    // App.tsx starts both loads back to back.
    void useAppSettingsStore.getState().loadSettings();
    await useSettingsStore.getState().loadSettings();

    expect(useSettingsStore.getState().discordMode).toBe("music");
  });

  it("writes a tuned preference through the repository and reloads the saved value after resetting memory", async () => {
    const key = SETTINGS.MUSIC_VIDEO_FIRST_ENABLED;
    await useAppSettingsStore.getState().loadSettings();
    expect(useAppSettingsStore.getState().values[key]).toBe("true");
    expect(await useAppSettingsStore.getState().setSettingValue(key, "false")).toBe(true);
    expect(db.setSetting).toHaveBeenCalledWith(key, "false");
    useAppSettingsStore.setState({ values: {}, loaded: false });
    await useAppSettingsStore.getState().loadSettings();
    expect(useAppSettingsStore.getState().values[key]).toBe("false");
  });

  it("marks a failed load so consumers can refuse to overwrite what they could not read (fixes batch #11)", async () => {
    db.getSetting.mockRejectedValueOnce(new Error("database is locked"));
    await useAppSettingsStore.getState().loadSettings();
    const state = useAppSettingsStore.getState();
    expect(state.loaded).toBe(true);
    expect(state.loadFailed).toBe(true);
    expect(state.lastError).toBe("database is locked");
    expect(state.values[SETTINGS.MUSIC_VIDEO_FIRST_ENABLED]).toBe("true");
  });

  it.each([
    [undefined, false],
    ["true", true],
    ["false", false],
  ])("starts DeArrow off unless it was turned on (stored %s)", async (stored, expected) => {
    if (stored !== undefined) db.stored[SETTINGS.DEARROW_ENABLED] = stored;
    useSettingsStore.setState({ dearrowEnabled: !expected });

    await useSettingsStore.getState().loadSettings();

    expect(useSettingsStore.getState().dearrowEnabled).toBe(expected);
  });
});

describe("tuned settings definitions", () => {
  it("defines both tuned settings as visible wired app-data booleans defaulting on", () => {
    for (const key of [SETTINGS.MUSIC_VIDEO_FIRST_ENABLED, SETTINGS.KEEP_WATCHING_VIEW_ENABLED]) {
      expect(getSettingDefinition(key)).toMatchObject({ area: "player", type: "boolean", defaultValue: "true", visibility: "visible", readiness: "wired", exportScope: "app-data" });
    }
  });
});
