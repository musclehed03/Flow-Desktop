import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../lib/i18n";
import { VoiceSettings } from "./VoiceSettings";
import { SETTINGS, SETTING_SCOPES } from "../../lib/settings/schema";
import { getSettingDefinition } from "../../lib/settings/values";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { useVoiceStore } from "../../store/useVoiceStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
}));

let host: HTMLDivElement;
let root: Root;
let available = true;

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  available = true;
  invokeMock.mockImplementation(async (command: string) => {
    switch (command) {
      case "voice_available":
        return available;
      case "voice_model_status":
        return { state: "absent", received: 0, total: 32166155 };
      default:
        return undefined;
    }
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  invokeMock.mockReset();
  useVoiceStore.setState({ statusByModel: {}, progressByModel: {} });
  useAppSettingsStore.setState({ values: {} });
});

describe("voice settings definitions", () => {
  it("voice is on by default, per profile; the model is the device's choice", () => {
    expect(SETTING_SCOPES[SETTINGS.VOICE_ENABLED]).toBe("profile");
    expect(SETTING_SCOPES[SETTINGS.VOICE_PAUSE_PLAYBACK]).toBe("profile");
    expect(SETTING_SCOPES[SETTINGS.VOICE_MODEL]).toBe("device");
    expect(getSettingDefinition(SETTINGS.VOICE_ENABLED).defaultValue).toBe("true");
    expect(getSettingDefinition(SETTINGS.VOICE_PAUSE_PLAYBACK).defaultValue).toBe("true");
    // The benchmark's decision: the small model is the default on modest
    // hardware; the bigger one stays a pick, never a surprise download.
    expect(getSettingDefinition(SETTINGS.VOICE_MODEL).defaultValue).toBe("tiny.en-q5_1");
    expect(getSettingDefinition(SETTINGS.VOICE_MODEL).allowedValues).toEqual([
      "tiny.en-q5_1",
      "base.en-q5_1",
    ]);
  });
});

describe("VoiceSettings", () => {
  it("renders nothing on a build that cannot listen", async () => {
    available = false;
    act(() => root.render(createElement(VoiceSettings)));
    await flush();
    expect(host.textContent).toBe("");
  });

  it("shows the model state honestly and starts the download on request", async () => {
    act(() => root.render(createElement(VoiceSettings)));
    await flush();
    expect(host.textContent).toContain("Voice Search");
    expect(host.textContent).toContain("Not downloaded yet");
    const select = host.querySelector<HTMLSelectElement>("#voice-model");
    expect(select?.value).toBe("tiny.en-q5_1");
    const download = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Download model",
    );
    expect(download).toBeTruthy();
    await act(async () => download!.click());
    expect(
      invokeMock.mock.calls.some(
        (call) => call[0] === "voice_model_download" && (call[1] as { model: string }).model === "tiny.en-q5_1",
      ),
    ).toBe(true);
  });

  it("the model pick writes the device-scoped setting", async () => {
    act(() => root.render(createElement(VoiceSettings)));
    await flush();
    const select = host.querySelector<HTMLSelectElement>("#voice-model")!;
    await act(async () => {
      select.value = "base.en-q5_1";
      select.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    await flush();
    expect(useAppSettingsStore.getState().values[SETTINGS.VOICE_MODEL]).toBe("base.en-q5_1");
  });
});
