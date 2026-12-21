import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeBackend } = vi.hoisted(() => ({ invokeBackend: vi.fn() }));
vi.mock("../api/errors", () => ({ invokeBackend }));

import {
  feedNativeAudio,
  listNativeAudioDevices,
  nativeAudio,
  nativeAudioOutputEngine,
  openNativeAudio,
} from "./nativeAudio";

const OPEN_RESULT = {
  active: true,
  exclusive: true,
  format: { sample_rate: 48000, channels: 2, container_bits: 32, valid_bits: 24, float: false },
  error: null,
};

const PIPEWIRE_OPEN_RESULT = {
  active: true,
  exclusive: false,
  format: { sample_rate: 48000, channels: 2, container_bits: 32, valid_bits: 24, float: false },
  error: null,
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("nativeAudio client", () => {
  it("passes camelCase args to the backend commands", async () => {
    invokeBackend.mockResolvedValueOnce([]);
    await listNativeAudioDevices();
    expect(invokeBackend).toHaveBeenCalledWith("native_audio_devices");

    invokeBackend.mockResolvedValueOnce(OPEN_RESULT);
    await openNativeAudio("endpoint-id", 48000, 2);
    expect(invokeBackend).toHaveBeenCalledWith("native_audio_open", {
      deviceId: "endpoint-id",
      sampleRate: 48000,
      channels: 2,
    });

    invokeBackend.mockResolvedValueOnce({ active: true, exclusive: true });
    await feedNativeAudio(new Uint8Array([0, 0, 0, 0]), 48000, 2);
    expect(invokeBackend).toHaveBeenCalledWith("native_audio_feed", {
      pcm: new Uint8Array([0, 0, 0, 0]),
      sampleRate: 48000,
      channels: 2,
    });
  });

  it("probes support once and caches the answer", async () => {
    vi.resetModules();
    const { nativeAudio: fresh } = await import("./nativeAudio");
    invokeBackend.mockResolvedValue({
      hardware_output_available: true,
      output_backend: "wasapi",
      engine: "Designer Core-Engine (hands 1aacba3, brain bb8863b)",
      supported_decoders: ["aac-lc"],
      stream: { active: false, exclusive: false },
    });
    await expect(fresh.probe()).resolves.toBe(true);
    await expect(fresh.probe()).resolves.toBe(true);
    expect(invokeBackend).toHaveBeenCalledTimes(1);
    expect(fresh.isSupported()).toBe(true);
    expect(fresh.getState()).toMatchObject({
      outputBackend: "wasapi",
      engine: "Designer Core-Engine (hands 1aacba3, brain bb8863b)",
    });
  });

  it("carries the engine-reported backend through the probe: none means no backend in this build", async () => {
    vi.resetModules();
    const { nativeAudio: fresh, nativeAudioOutputEngine: freshEngine } = await import("./nativeAudio");
    invokeBackend.mockResolvedValue({
      hardware_output_available: false,
      output_backend: "none",
      engine: "Designer Core-Engine (hands 1aacba3, brain bb8863b)",
      supported_decoders: ["aac-lc"],
      stream: { active: false, exclusive: false },
    });
    await expect(fresh.probe()).resolves.toBe(false);
    expect(fresh.getState().outputBackend).toBe("none");
    expect(freshEngine.label).toBe("Designer Core-Engine™");
    const caps = freshEngine.capabilities();
    expect(caps.exclusiveMode).toBe(false);
    expect(caps.bitPerfect).toBe(false);
    expect(caps.path).toContain("no output backend in this build");
  });

  it("a failed probe means unsupported, not an exception", async () => {
    vi.resetModules();
    const { nativeAudio: fresh } = await import("./nativeAudio");
    invokeBackend.mockRejectedValueOnce(new Error("backend down"));
    await expect(fresh.probe()).resolves.toBe(false);
    expect(fresh.isSupported()).toBe(false);
  });

  it("a successful open engages the stream and clears any earlier error", async () => {
    invokeBackend
      .mockResolvedValueOnce({ active: false, exclusive: false, format: null, error: "device busy" })
      .mockResolvedValueOnce(OPEN_RESULT);
    await nativeAudio.open(48000, 2);
    expect(nativeAudio.getState()).toMatchObject({ engaged: false, error: "device busy" });
    await nativeAudio.open(48000, 2);
    expect(nativeAudio.getState()).toMatchObject({
      engaged: true,
      exclusive: true,
      error: null,
      format: OPEN_RESULT.format,
    });
  });

  it("a successful PipeWire open engages the stream without claiming exclusive", async () => {
    invokeBackend.mockResolvedValueOnce(PIPEWIRE_OPEN_RESULT);
    await nativeAudio.open(48000, 2);
    expect(nativeAudio.getState()).toMatchObject({
      engaged: true,
      exclusive: false,
      error: null,
      format: PIPEWIRE_OPEN_RESULT.format,
    });
    expect(nativeAudioOutputEngine.isAvailable()).toBe(true);
    const caps = nativeAudioOutputEngine.capabilities();
    expect(caps.exclusiveMode).toBe(false);
    expect(caps.bitPerfect).toBe(false);
    expect(caps.path).toContain("Native device");
    expect(caps.path).toContain("48000");
  });

  it("a feed on a live non-exclusive stream keeps the engagement", async () => {
    invokeBackend.mockResolvedValueOnce(PIPEWIRE_OPEN_RESULT);
    await nativeAudio.open(48000, 2);
    invokeBackend.mockResolvedValueOnce({
      active: true,
      exclusive: false,
      format: PIPEWIRE_OPEN_RESULT.format,
      error: null,
      underrun_frames: 0,
      queued_frames: 10,
      pending_device_frames: 0,
    });
    await nativeAudio.feed(new Uint8Array([0, 0, 0, 0]), 48000, 2);
    expect(nativeAudio.getState()).toMatchObject({ engaged: true, exclusive: false, error: null });
  });

  it("close releases the stream but keeps the failure reason until the next open", async () => {
    invokeBackend.mockResolvedValueOnce({ active: false, exclusive: false, format: null, error: "device busy" });
    await nativeAudio.open(48000, 2);
    invokeBackend.mockResolvedValueOnce(undefined);
    await nativeAudio.close();
    expect(nativeAudio.getState()).toMatchObject({ engaged: false, error: "device busy" });
  });

  it("a feed against a dead stream ends the engagement", async () => {
    invokeBackend.mockResolvedValueOnce(OPEN_RESULT);
    await nativeAudio.open(48000, 2);
    invokeBackend.mockResolvedValueOnce({
      active: false,
      exclusive: false,
      format: null,
      error: "device removed",
      underrun_frames: 0,
      queued_frames: 0,
      pending_device_frames: 0,
    });
    await nativeAudio.feed(new Uint8Array([0, 0, 0, 0]), 48000, 2);
    expect(nativeAudio.getState()).toMatchObject({ engaged: false, error: "device removed" });
  });
});

describe("nativeAudioOutputEngine registry object", () => {
  it("never claims bit-perfect, even while exclusive", async () => {
    invokeBackend.mockResolvedValueOnce(OPEN_RESULT);
    await nativeAudio.open(48000, 2);
    expect(nativeAudioOutputEngine.isAvailable()).toBe(true);
    const caps = nativeAudioOutputEngine.capabilities();
    expect(caps.exclusiveMode).toBe(true);
    expect(caps.bitPerfect).toBe(false);
    expect(caps.path).toContain("48000");
  });

  it("reports the failure reason while idle, never exclusive", async () => {
    invokeBackend.mockResolvedValueOnce({ active: false, exclusive: false, format: null, error: "device busy" });
    await nativeAudio.open(48000, 2);
    expect(nativeAudioOutputEngine.isAvailable()).toBe(false);
    const caps = nativeAudioOutputEngine.capabilities();
    expect(caps.exclusiveMode).toBe(false);
    expect(caps.bitPerfect).toBe(false);
    expect(caps.path).toContain("device busy");
  });
});

describe("nativeAudio Step E (verified EQ + measured quality)", () => {
  it("setEq invokes the backend with the curve and records the starting verdict", async () => {
    vi.resetModules();
    const { nativeAudio: fresh } = await import("./nativeAudio");
    const curve = {
      preampDb: -3,
      bands: [{ frequency: 1000, gain: 6, q: 1, type: "PEAK" as const, enabled: true }],
    };
    invokeBackend.mockResolvedValueOnce({
      status: "not_measured",
      verified: false,
      reasons: ["verification pending — measuring the applied curve"],
    });
    const verdict = await fresh.setEq(curve);
    expect(invokeBackend).toHaveBeenCalledWith("native_audio_set_eq", { curve });
    expect(verdict.status).toBe("not_measured");
    expect(fresh.getState().eqVerification.status).toBe("not_measured");

    invokeBackend.mockResolvedValueOnce(null);
    await fresh.setEq(null);
    expect(invokeBackend).toHaveBeenCalledWith("native_audio_set_eq", { curve: null });
  });

  it("eqStatus carries the verdict and the measured quality into the state", async () => {
    vi.resetModules();
    const { nativeAudio: fresh } = await import("./nativeAudio");
    invokeBackend.mockResolvedValueOnce({
      eqVerification: { status: "verified", verified: true, reasons: ["verified: 3/3 active EQ bands moved in the claimed direction"] },
      measuredQuality: {
        spectralCeilingHz: 16000,
        contentSampleRate: 44100,
        lossyOrigin: true,
        originClass: "mp3_128_or_below",
        confidence: 0.9,
      },
      autoEq: {
        state: "applied",
        inputsUsed: ["track", "taste"],
        deviceProfileId: null,
        curve: { preampDb: -2, bands: [] },
        detail: null,
      },
    });
    const status = await fresh.eqStatus();
    expect(invokeBackend).toHaveBeenCalledWith("native_audio_eq_status");
    expect(status.measuredQuality?.lossyOrigin).toBe(true);
    expect(fresh.getState().eqVerification).toMatchObject({ status: "verified", verified: true });
    expect(fresh.getState().measuredQuality).toMatchObject({ spectralCeilingHz: 16000, originClass: "mp3_128_or_below" });
    // Step E-Auto rides the same snapshot: state + the inputs it used.
    expect(fresh.getState().autoEq).toMatchObject({ state: "applied", inputsUsed: ["track", "taste"] });
  });

  it("setAutoEqConfig invokes the backend and records the standing it returns", async () => {
    vi.resetModules();
    const { nativeAudio: fresh } = await import("./nativeAudio");
    const config = {
      enabled: true,
      takeover: true,
      tasteGainsDb: new Array(31).fill(0),
      deviceGainsDb: null,
      deviceProfileId: null,
    };
    invokeBackend.mockResolvedValueOnce({
      state: "pending",
      inputsUsed: [],
      deviceProfileId: null,
      curve: null,
      detail: null,
    });
    const status = await fresh.setAutoEqConfig(config);
    expect(invokeBackend).toHaveBeenCalledWith("native_audio_set_auto_eq_config", { config });
    expect(status.state).toBe("pending");
    expect(fresh.getState().autoEq.state).toBe("pending");
  });
});
