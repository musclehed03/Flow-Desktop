// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PLAYER_BUTTON_ROWS, usePlayerButton, type PlayerButtonId } from "./playerButtons";
import { useAppSettingsStore } from "../store/useAppSettingsStore";
import { SETTINGS } from "./settings/schema";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  useAppSettingsStore.setState((s) => ({ values: { ...s.values, [SETTINGS.PLAYER_BUTTON_DEVIANT_CONTROLS]: "true" } }));
});

afterEach(() => {
  useAppSettingsStore.setState((s) => ({ values: { ...s.values, [SETTINGS.PLAYER_BUTTON_DEVIANT_CONTROLS]: "true" } }));
});

function Probe({ id }: { id: PlayerButtonId }) {
  const shown = usePlayerButton(id);
  return createElement("span", null, shown ? "shown" : "hidden");
}

describe("player button rows", () => {
  it("covers every button the bar can hide, Play and Settings always stay", () => {
    const ids = PLAYER_BUTTON_ROWS.map((row) => row.id);
    expect(ids).toContain("deviantControls");
    expect(ids).not.toContain("play" as never);
    for (const row of PLAYER_BUTTON_ROWS) {
      expect(row.title).toMatch(/^settings_button_/);
      expect(row.summary).toMatch(/^settings_button_.*_desc$/);
    }
  });

  it("shows the Deviant Controls button by default and hides it when switched off", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      const row = PLAYER_BUTTON_ROWS.find((candidate) => candidate.id === "deviantControls")!;
      expect(row.setting).toBe(SETTINGS.PLAYER_BUTTON_DEVIANT_CONTROLS);
      await act(async () => {
        root.render(createElement(Probe, { id: "deviantControls" }));
      });
      expect(host.textContent).toBe("shown");
      await act(async () => {
        useAppSettingsStore.setState((s) => ({ values: { ...s.values, [row.setting]: "false" } }));
      });
      expect(host.textContent).toBe("hidden");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
