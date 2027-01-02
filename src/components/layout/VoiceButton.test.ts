import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../lib/i18n";
import { VoiceButton } from "./VoiceButton";
import { SETTINGS } from "../../lib/settings/schema";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { useSearchHistoryStore } from "../../store/useSearchHistoryStore";
import { useUiStore } from "../../store/useUiStore";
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
let modelState: "absent" | "ready" = "absent";
let available = true;
let transcript = "lofi beats";

function mockBackend() {
  invokeMock.mockImplementation(async (command: string) => {
    switch (command) {
      case "voice_available":
        return available;
      case "voice_model_status":
        return { state: modelState, received: 0, total: 32166155 };
      case "voice_finish":
        return { text: transcript };
      default:
        return undefined;
    }
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function renderButton() {
  act(() => {
    root.render(createElement(MemoryRouter, null, createElement(VoiceButton)));
  });
  await flush();
  return host.querySelector("button");
}

function press(element: Element, type: string) {
  act(() => {
    element.dispatchEvent(new window.MouseEvent(type, { bubbles: true }));
  });
}

function calledWith(command: string): boolean {
  return invokeMock.mock.calls.some((call) => call[0] === command);
}

beforeEach(() => {
  modelState = "absent";
  available = true;
  transcript = "lofi beats";
  mockBackend();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  invokeMock.mockReset();
  useVoiceStore.setState({
    available: null,
    phase: "idle",
    level: 0,
    statusByModel: {},
    progressByModel: {},
  });
  useUiStore.setState({ toast: null, searchQuery: "" });
  useAppSettingsStore.setState({ values: {} });
  useSearchHistoryStore.setState({ entries: [] });
});

describe("VoiceButton", () => {
  it("renders nothing when this build cannot listen", async () => {
    available = false;
    const button = await renderButton();
    expect(button).toBeNull();
  });

  it("renders nothing while the setting is off — the off switch is real", async () => {
    useAppSettingsStore.setState({
      values: { [SETTINGS.VOICE_ENABLED]: "false" },
    });
    const button = await renderButton();
    expect(button).toBeNull();
  });

  it("with no model on the device, a press offers the download instead of failing", async () => {
    const button = await renderButton();
    expect(button?.textContent).toContain("Voice");
    press(button!, "pointerdown");
    await flush();
    const toast = useUiStore.getState().toast;
    expect(toast?.message).toContain("needs its speech model first");
    expect(toast?.actions[0]?.label).toBe("Download");
    expect(calledWith("voice_begin")).toBe(false);
    await act(async () => toast?.actions[0]?.onSelect?.());
    expect(calledWith("voice_model_download")).toBe(true);
  });

  it("dictation lands the transcript in the search box and the history", async () => {
    modelState = "ready";
    const button = await renderButton();
    press(button!, "pointerdown");
    await flush();
    expect(calledWith("voice_begin")).toBe(true);
    expect(useVoiceStore.getState().phase).toBe("listening");
    expect(host.querySelector("button")?.textContent).toContain("Listening");
    // A quick tap latches; the next tap stops and transcribes.
    press(host.querySelector("button")!, "pointerup");
    press(host.querySelector("button")!, "pointerdown");
    press(host.querySelector("button")!, "pointerup");
    await flush();
    expect(calledWith("voice_finish")).toBe(true);
    expect(useUiStore.getState().searchQuery).toBe("lofi beats");
    expect(useUiStore.getState().toast?.message).toBe("Heard: lofi beats");
    expect(
      useSearchHistoryStore.getState().entries.some((entry) => entry.query === "lofi beats"),
    ).toBe(true);
    expect(useVoiceStore.getState().phase).toBe("idle");
  });

  it("a fast tap latches even when the begin lands after the release; the next tap stops", async () => {
    modelState = "ready";
    const button = await renderButton();
    // No flush between down and up: the release is handled while the async
    // begin is still in flight — the fast-tap case seen on device, where the
    // latch was lost and the stop tap latched a second time instead.
    press(button!, "pointerdown");
    press(host.querySelector("button")!, "pointerup");
    await flush();
    expect(calledWith("voice_begin")).toBe(true);
    expect(useVoiceStore.getState().phase).toBe("listening");
    press(host.querySelector("button")!, "pointerdown");
    press(host.querySelector("button")!, "pointerup");
    await flush();
    expect(calledWith("voice_finish")).toBe(true);
    expect(useVoiceStore.getState().phase).toBe("idle");
  });

  it("nothing heard is said out loud, never silence and never a guess", async () => {
    modelState = "ready";
    transcript = "   ";
    const button = await renderButton();
    press(button!, "pointerdown");
    await flush();
    press(host.querySelector("button")!, "pointerup");
    press(host.querySelector("button")!, "pointerdown");
    press(host.querySelector("button")!, "pointerup");
    await flush();
    expect(useUiStore.getState().toast?.message).toContain("could not make out any words");
    expect(useUiStore.getState().searchQuery).toBe("");
  });

  it("Escape cancels a listen in progress", async () => {
    modelState = "ready";
    const button = await renderButton();
    press(button!, "pointerdown");
    await flush();
    expect(useVoiceStore.getState().phase).toBe("listening");
    act(() => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
    });
    await flush();
    expect(calledWith("voice_cancel")).toBe(true);
    expect(useVoiceStore.getState().phase).toBe("idle");
  });
});
