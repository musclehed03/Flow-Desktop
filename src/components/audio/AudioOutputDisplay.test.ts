import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { tooltipTextFor } from "../ui/GlobalTooltip";
import { AudioOutputDisplay } from "./AudioOutputDisplay";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.replaceChildren();
});

describe("AudioOutputDisplay", () => {
  it("renders live stream as display-only grayscale status with solid border and fast tooltip", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        createElement(AudioOutputDisplay, {
          variant: "full",
          tone: "surface",
          info: {
            source: "stream",
            label: "SP-0254 SPK",
            sinkName: "bluez_output.1",
            port: "Headset",
            kind: "bluetooth",
            backend: "PipeWire",
            reason: null,
          },
        }),
      );
    });

    const el = host.querySelector<HTMLElement>("[data-audio-output-display]");
    expect(el).not.toBeNull();
    expect(el?.tagName).not.toBe("BUTTON");
    expect(host.querySelector("button")).toBeNull();
    expect(el?.getAttribute("role")).toBe("status");
    expect(el?.getAttribute("tabindex")).toBe("0");
    expect(el?.getAttribute("title")).toBeNull();
    expect(el?.className).toContain("border-solid");
    expect(el?.textContent).toContain("SP-0254 SPK");
    expect(el?.textContent).toContain("Live");
    expect(el?.querySelector("svg")).not.toBeNull();
    expect(tooltipTextFor(el!)).toBe("Audio output: SP-0254 SPK");
    expect(el?.dataset.tooltipDetail).toContain("Active app stream");

    await act(async () => root.unmount());
  });

  it("renders fallback default sink with dashed border and explicit Default text", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        createElement(AudioOutputDisplay, {
          variant: "full",
          tone: "surface",
          info: {
            source: "default_sink",
            label: "Built-in Audio Analog Stereo",
            sinkName: "alsa_output.pci-0000_00_1f.3.analog-stereo",
            port: "Speakers",
            kind: "speaker",
            backend: "PipeWire",
            reason: null,
          },
        }),
      );
    });

    const el = host.querySelector<HTMLElement>("[data-audio-output-display]");
    expect(el?.dataset.audioOutputSource).toBe("default_sink");
    expect(el?.className).toContain("border-dashed");
    expect(el?.textContent).toContain("Built-in Audio Analog Stereo");
    expect(el?.textContent).toContain("Default");
    expect(el?.dataset.tooltipDetail).toContain("System default (no active stream)");

    await act(async () => root.unmount());
  });

  it("renders honest unknown with dotted border, Unknown label, and reason in tooltip", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        createElement(AudioOutputDisplay, {
          variant: "compact",
          tone: "dark",
          info: {
            source: "unknown",
            label: null,
            sinkName: null,
            port: null,
            kind: "unknown",
            backend: null,
            reason: "Audio server unavailable",
          },
        }),
      );
    });

    const el = host.querySelector<HTMLElement>("[data-audio-output-display]");
    expect(el?.dataset.audioOutputSource).toBe("unknown");
    expect(el?.className).toContain("border-dotted");
    expect(el?.textContent).toContain("Unknown output");
    expect(tooltipTextFor(el!)).toBe("Audio output: Unknown");
    expect(el?.dataset.tooltipDetail).toContain("Audio server unavailable");

    await act(async () => root.unmount());
  });
});
