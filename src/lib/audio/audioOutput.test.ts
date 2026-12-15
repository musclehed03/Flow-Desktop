import { afterEach, describe, expect, it, vi } from "vitest";

const { invokeBackendMock } = vi.hoisted(() => ({
  invokeBackendMock: vi.fn(),
}));

vi.mock("../api/errors", () => ({
  invokeBackend: invokeBackendMock,
}));

import {
  buildAudioOutputCopy,
  fetchAudioOutputSink,
  normalizeAudioOutputInfo,
  resetAudioOutputClientForTests,
} from "./audioOutput";

afterEach(() => {
  invokeBackendMock.mockReset();
  resetAudioOutputClientForTests();
});

describe("normalizeAudioOutputInfo", () => {
  it("normalizes a live PipeWire stream payload", () => {
    const info = normalizeAudioOutputInfo({
      source: "stream",
      label: "SP-0254 SPK",
      sinkName: "bluez_output.9D_8F_5D_FC_E0_0E.1",
      port: "Headset",
      kind: "bluetooth",
      backend: "PipeWire",
      reason: null,
    });

    expect(info).toEqual({
      source: "stream",
      label: "SP-0254 SPK",
      sinkName: "bluez_output.9D_8F_5D_FC_E0_0E.1",
      port: "Headset",
      kind: "bluetooth",
      backend: "PipeWire",
      reason: null,
    });
  });

  it("forces honest unknown if source claims stream/default but has no label or sinkName", () => {
    const info = normalizeAudioOutputInfo({
      source: "stream",
      label: "   ",
      sinkName: "",
      kind: "speaker",
    });

    expect(info.source).toBe("unknown");
    expect(info.label).toBeNull();
    expect(info.kind).toBe("unknown");
    expect(info.reason).toBeTruthy();
  });

  it("returns honest unknown for malformed payloads", () => {
    expect(normalizeAudioOutputInfo(null).source).toBe("unknown");
    expect(normalizeAudioOutputInfo("bad").source).toBe("unknown");
  });
});

describe("buildAudioOutputCopy", () => {
  it("uses solid border and Live tag for active per-app stream", () => {
    const copy = buildAudioOutputCopy({
      source: "stream",
      label: "SP-0254 SPK",
      sinkName: "bluez_output.1",
      port: "Headset",
      kind: "bluetooth",
      backend: "PipeWire",
      reason: null,
    });

    expect(copy.displayLabel).toBe("SP-0254 SPK");
    expect(copy.sourceTag).toBe("Live");
    expect(copy.borderStyle).toBe("solid");
    expect(copy.tooltipTitle).toBe("Audio output: SP-0254 SPK");
    expect(copy.tooltipDetail).toBe("Active app stream · Headset · Bluetooth · PipeWire");
    expect(copy.ariaLabel).toContain("Active app stream");
  });

  it("uses dashed border and Default tag for fallback default sink", () => {
    const copy = buildAudioOutputCopy({
      source: "default_sink",
      label: "Built-in Audio Analog Stereo",
      sinkName: "alsa_output.pci-0000_00_1f.3.analog-stereo",
      port: "Speakers",
      kind: "speaker",
      backend: "PipeWire",
      reason: null,
    });

    expect(copy.displayLabel).toBe("Built-in Audio Analog Stereo");
    expect(copy.sourceTag).toBe("Default");
    expect(copy.borderStyle).toBe("dashed");
    expect(copy.tooltipDetail).toBe("System default (no active stream) · Speakers · PipeWire");
  });

  it("uses dotted border and Unknown tag with honest reason when unknown", () => {
    const copy = buildAudioOutputCopy({
      source: "unknown",
      label: null,
      sinkName: null,
      port: null,
      kind: "unknown",
      backend: null,
      reason: "Audio server unavailable",
    });

    expect(copy.displayLabel).toBe("Unknown output");
    expect(copy.sourceTag).toBe("Unknown");
    expect(copy.borderStyle).toBe("dotted");
    expect(copy.tooltipTitle).toBe("Audio output: Unknown");
    expect(copy.tooltipDetail).toBe("Output unknown · Audio server unavailable");
  });
});

describe("fetchAudioOutputSink", () => {
  it("invokes get_audio_output_sink and normalizes response", async () => {
    invokeBackendMock.mockResolvedValueOnce({
      source: "default_sink",
      label: "Easy Effects Sink",
      sinkName: "easyeffects_sink",
      port: null,
      kind: "virtual",
      backend: "PipeWire",
      reason: null,
    });

    const info = await fetchAudioOutputSink();
    expect(invokeBackendMock).toHaveBeenCalledWith("get_audio_output_sink");
    expect(info.source).toBe("default_sink");
    expect(info.label).toBe("Easy Effects Sink");
    expect(info.kind).toBe("virtual");
  });

  it("returns honest unknown when backend invocation fails", async () => {
    invokeBackendMock.mockRejectedValueOnce(new Error("no tauri"));

    const info = await fetchAudioOutputSink();
    expect(info.source).toBe("unknown");
    expect(info.label).toBeNull();
    expect(info.reason).toBe("Audio server unavailable");
  });
});
