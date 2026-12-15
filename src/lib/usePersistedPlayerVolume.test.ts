import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setSetting } from "./api/db";
import { SETTINGS } from "./settings/schema";
import { usePersistedPlayerVolume } from "./usePersistedPlayerVolume";
import { getSettingValue, useAppSettingsStore } from "../store/useAppSettingsStore";
import { useMusicPlayerStore } from "../store/useMusicPlayerStore";
import { usePlayerStore } from "../store/usePlayerStore";

vi.mock("./api/db", () => ({
  getSetting: vi.fn(async () => null),
  setSetting: vi.fn(async () => undefined),
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function VolumeHost() {
  usePersistedPlayerVolume();
  return null;
}

interface MountedHost {
  root: ReturnType<typeof createRoot>;
  el: HTMLDivElement;
  unmount: () => Promise<void>;
}

const mounted: MountedHost[] = [];

afterEach(async () => {
  while (mounted.length > 0) {
    const entry = mounted.pop()!;
    await entry.unmount();
  }
  // Leave both engines at full volume, unmuted, for the next test.
  usePlayerStore.setState({ volume: 1, muted: false, volumeBoost: 1 });
  useMusicPlayerStore.setState({ volume: 1, isMuted: false });
  useAppSettingsStore.setState({ loaded: false });
  vi.mocked(setSetting).mockClear();
  vi.useRealTimers();
});

async function mount(): Promise<MountedHost> {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  let unmounted = false;
  const entry: MountedHost = {
    root,
    el,
    unmount: async () => {
      if (unmounted) return;
      unmounted = true;
      await act(async () => root.unmount());
      el.remove();
    },
  };
  mounted.push(entry);
  await act(async () => root.render(createElement(VolumeHost)));
  return entry;
}

describe("one shared volume (fixes batch #5)", () => {
  it("hydrates both engines from the shared settings", async () => {
    useAppSettingsStore.getState().hydrateSettings({
      [SETTINGS.PLAYER_VOLUME]: "0.4",
      [SETTINGS.PLAYER_MUTED]: "false",
    });
    await mount();
    expect(usePlayerStore.getState().volume).toBe(0.4);
    expect(useMusicPlayerStore.getState().volume).toBe(0.4);
    expect(usePlayerStore.getState().muted).toBe(false);
    expect(useMusicPlayerStore.getState().isMuted).toBe(false);
  });

  it("mirrors a video volume change into music, and a music change into video", async () => {
    useAppSettingsStore.getState().hydrateSettings({
      [SETTINGS.PLAYER_VOLUME]: "0.5",
      [SETTINGS.PLAYER_MUTED]: "false",
    });
    await mount();
    await act(async () => usePlayerStore.getState().setVolume(0.7));
    expect(useMusicPlayerStore.getState().volume).toBe(0.7);
    await act(async () => useMusicPlayerStore.getState().setVolume(0.2));
    expect(usePlayerStore.getState().volume).toBe(0.2);
  });

  it("mirrors mute both ways", async () => {
    useAppSettingsStore.getState().hydrateSettings({
      [SETTINGS.PLAYER_VOLUME]: "0.5",
      [SETTINGS.PLAYER_MUTED]: "false",
    });
    await mount();
    await act(async () => useMusicPlayerStore.getState().setMuted(true));
    expect(usePlayerStore.getState().muted).toBe(true);
    await act(async () => usePlayerStore.getState().setMuted(false));
    expect(useMusicPlayerStore.getState().isMuted).toBe(false);
  });

  it("does not snap back when a second host mounts or unmounts mid-debounce", async () => {
    vi.useFakeTimers();
    useAppSettingsStore.getState().hydrateSettings({
      [SETTINGS.PLAYER_VOLUME]: "0.4",
      [SETTINGS.PLAYER_MUTED]: "false",
    });
    await mount();

    await act(async () => usePlayerStore.getState().setVolume(0.25));
    expect(usePlayerStore.getState().volume).toBe(0.25);
    expect(useMusicPlayerStore.getState().volume).toBe(0.25);

    // Second host (e.g. Player) mounts before the 300ms persist debounce fires.
    const second = await mount();
    expect(usePlayerStore.getState().volume).toBe(0.25);
    expect(useMusicPlayerStore.getState().volume).toBe(0.25);

    // Unmounting the second host must not cancel the shared persist timer.
    await second.unmount();
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(getSettingValue(SETTINGS.PLAYER_VOLUME)).toBe("0.25");
    expect(setSetting).toHaveBeenCalledWith(SETTINGS.PLAYER_VOLUME, "0.25");
    expect(
      vi.mocked(setSetting).mock.calls.filter(([key]) => key === SETTINGS.PLAYER_VOLUME),
    ).toHaveLength(1);
  });

  it("rehydrates the persisted volume on remount instead of default 1.0", async () => {
    useAppSettingsStore.getState().hydrateSettings({
      [SETTINGS.PLAYER_VOLUME]: "0.35",
      [SETTINGS.PLAYER_MUTED]: "true",
    });
    const first = await mount();
    expect(usePlayerStore.getState().volume).toBe(0.35);
    expect(useMusicPlayerStore.getState().volume).toBe(0.35);
    expect(usePlayerStore.getState().muted).toBe(true);
    expect(useMusicPlayerStore.getState().isMuted).toBe(true);

    await first.unmount();

    // Simulate stores returning to default 1.0 before remount.
    usePlayerStore.setState({ volume: 1, muted: false });
    useMusicPlayerStore.setState({ volume: 1, isMuted: false });

    await mount();
    expect(usePlayerStore.getState().volume).toBe(0.35);
    expect(useMusicPlayerStore.getState().volume).toBe(0.35);
    expect(usePlayerStore.getState().muted).toBe(true);
    expect(useMusicPlayerStore.getState().isMuted).toBe(true);
    expect(getSettingValue(SETTINGS.PLAYER_VOLUME)).toBe("0.35");
  });

  it("flushes pending volume on last unmount so remount keeps the latest level", async () => {
    vi.useFakeTimers();
    useAppSettingsStore.getState().hydrateSettings({
      [SETTINGS.PLAYER_VOLUME]: "0.4",
      [SETTINGS.PLAYER_MUTED]: "false",
    });
    const first = await mount();

    await act(async () => useMusicPlayerStore.getState().setVolume(0.2));
    // Unmount before the 300ms debounce fires.
    await first.unmount();

    expect(getSettingValue(SETTINGS.PLAYER_VOLUME)).toBe("0.2");
    expect(setSetting).toHaveBeenCalledWith(SETTINGS.PLAYER_VOLUME, "0.2");

    // Reset stores to default 1.0 and remount.
    usePlayerStore.setState({ volume: 1, muted: false });
    useMusicPlayerStore.setState({ volume: 1, isMuted: false });

    await mount();
    expect(usePlayerStore.getState().volume).toBe(0.2);
    expect(useMusicPlayerStore.getState().volume).toBe(0.2);
  });

  it("converges both engines on the persisted value when they diverge in opposite directions", async () => {
    useAppSettingsStore.getState().hydrateSettings({
      [SETTINGS.PLAYER_VOLUME]: "0.4",
      [SETTINGS.PLAYER_MUTED]: "false",
    });
    await mount();

    await act(async () => {
      usePlayerStore.setState({ volume: 0.9 });
      useMusicPlayerStore.setState({ volume: 0.1 });
    });

    expect(usePlayerStore.getState().volume).toBe(0.4);
    expect(useMusicPlayerStore.getState().volume).toBe(0.4);
    expect(getSettingValue(SETTINGS.PLAYER_VOLUME)).toBe("0.4");
  });

  it("converges overlapping mounts on the persisted value when settings finish loading later", async () => {
    await mount();
    await mount();

    await act(async () => {
      useAppSettingsStore.getState().hydrateSettings({
        [SETTINGS.PLAYER_VOLUME]: "0.3",
        [SETTINGS.PLAYER_MUTED]: "false",
      });
    });

    expect(usePlayerStore.getState().volume).toBe(0.3);
    expect(useMusicPlayerStore.getState().volume).toBe(0.3);
    expect(setSetting).not.toHaveBeenCalled();
  });
});
