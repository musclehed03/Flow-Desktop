import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EqGraphSpec } from "./eq/graphPlan";
import type { NativeAudioOpenResult } from "./nativeAudio";

const OPUS = 'audio/webm; codecs="opus"';
const AAC = 'audio/mp4; codecs="mp4a.40.2"';

/** Fake web-audio world, mirroring musicAudioEngine.lifecycle.test.ts, plus the worklet tap. */
class FakeParam {
  value = 1;

  setValueAtTime() {}
  linearRampToValueAtTime() {}
  exponentialRampToValueAtTime() {}
  setTargetAtTime() {}
}

class FakeNode {
  connect = vi.fn(function (this: FakeNode) { return this; });
  disconnect = vi.fn();
}

const workletNodes: FakeWorkletNode[] = [];

class FakeWorkletNode extends FakeNode {
  port = { onmessage: null as ((event: { data: unknown }) => void) | null, postMessage: vi.fn() };
  constructor() {
    super();
    workletNodes.push(this);
  }
}

class FakeContext extends EventTarget {
  sources: FakeNode[] = [];
  state: AudioContextState = "running";
  sampleRate = 48_000;
  currentTime = 0;
  destination = new FakeNode();
  audioWorklet = { addModule: vi.fn(async () => undefined) };

  createMediaElementSource() {
    const node = new FakeNode();
    this.sources.push(node);
    return node;
  }
  createGain() {
    return Object.assign(new FakeNode(), { gain: new FakeParam() });
  }
  createAnalyser() {
    return new FakeNode();
  }
  createDynamicsCompressor() {
    return Object.assign(new FakeNode(), {
      threshold: new FakeParam(),
      knee: new FakeParam(),
      ratio: new FakeParam(),
      attack: new FakeParam(),
      release: new FakeParam(),
    });
  }
  createBiquadFilter() {
    return Object.assign(new FakeNode(), {
      frequency: new FakeParam(),
      Q: new FakeParam(),
      gain: new FakeParam(),
    });
  }
  createDelay() {
    return Object.assign(new FakeNode(), { delayTime: new FakeParam() });
  }
  createWaveShaper() {
    return Object.assign(new FakeNode(), { curve: null as Float32Array | null });
  }
  createBufferSource() {
    return Object.assign(new FakeNode(), {
      buffer: null,
      start: vi.fn(),
      stop: vi.fn(),
    });
  }
  createBuffer() {
    return { getChannelData: () => new Float32Array(1), length: 1, sampleRate: 48_000 };
  }
  resume = vi.fn(async () => undefined);
  suspend = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
}

const elements = (): [HTMLAudioElement, HTMLAudioElement] => {
  const pair = [document.createElement("audio"), document.createElement("audio")] as [
    HTMLAudioElement,
    HTMLAudioElement,
  ];
  for (const el of pair) {
    Object.defineProperty(el, "currentSrc", { value: "https://example.invalid/track.opus", configurable: true });
    el.load = vi.fn();
    el.pause = vi.fn();
    el.play = vi.fn(async () => undefined);
    Object.defineProperty(el, "paused", { value: false, configurable: true });
  }
  return pair;
};

async function freshEngine() {
  vi.resetModules();
  const { musicAudioEngine } = await import("./musicAudioEngine");
  return musicAudioEngine;
}

function mockSink(openResult: NativeAudioOpenResult = {
  active: true,
  exclusive: true,
  format: { sample_rate: 48000, channels: 2, container_bits: 32, valid_bits: 24, float: false },
  error: null,
}) {
  return {
    isAvailable: () => true,
    open: vi.fn(async () => openResult),
    feed: vi.fn(async () => ({
      active: true, exclusive: true,
      format: { sample_rate: 48000, channels: 2, container_bits: 32, valid_bits: 24, float: false },
      error: null, underrun_frames: 0, queued_frames: 0, pending_device_frames: 0,
    })),
    close: vi.fn(async () => undefined),
    setEq: vi.fn(async () => ({
      status: "not_measured" as const,
      verified: false,
      reasons: ["verification pending — measuring the applied curve"],
    })),
    eqStatus: vi.fn(async () => ({
      eqVerification: {
        status: "not_measured" as const,
        verified: false,
        reasons: ["verification pending — measuring the applied curve"],
      },
      measuredQuality: null,
      autoEq: {
        state: "pending" as const,
        inputsUsed: [],
        deviceProfileId: null,
        curve: null,
        detail: null,
      },
    })),
    setAutoEqConfig: vi.fn(async () => ({
      state: "pending" as const,
      inputsUsed: [],
      deviceProfileId: null,
      curve: null,
      detail: null,
    })),
  };
}

describe("musicAudioEngine native output (Deviant Audio Engine)", () => {
  let contexts: FakeContext[] = [];

  beforeEach(() => {
    contexts = [];
    workletNodes.length = 0;
    vi.stubGlobal(
      "AudioContext",
      class extends FakeContext {
        constructor() {
          super();
          contexts.push(this);
        }
      },
    );
    vi.stubGlobal("AudioWorkletNode", FakeWorkletNode);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  async function setupDirect() {
    const engine = await freshEngine();
    const pair = elements();
    engine.attach(pair);
    engine.setDirectMode(true);
    engine.setSourceSampleRate(48_000, OPUS);
    const sink = mockSink();
    engine.setNativeSink(sink);
    await engine.play();
    return { engine, pair, sink };
  }

  it("opens the native stream and builds the tap graph for a Direct Opus track", async () => {
    const { engine, sink } = await setupDirect();
    expect(sink.open).toHaveBeenCalledWith(48000, 2);
    expect(contexts.length).toBe(1);
    const ctx = contexts[0]!;
    expect(ctx.audioWorklet.addModule).toHaveBeenCalledTimes(1);
    // The worklet must load from a real emitted-chunk URL (the ?worklet
    // import) — never a data: URL, which is how the production build used to
    // inline the raw TypeScript source and fail to load on-device.
    const workletUrl = (ctx.audioWorklet.addModule as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(typeof workletUrl).toBe("string");
    expect(workletUrl).not.toMatch(/^data:/);
    expect(workletNodes.length).toBe(1);
    expect(engine.getNativeState()).toMatchObject({ engaged: true, exclusive: true, error: null });
    // The source feeds the tap, not the mixer.
    expect(ctx.sources[0]!.connect).toHaveBeenCalledWith(workletNodes[0]!);
    await engine.dispose();
  });

  it("engages a PipeWire stream: playing natively, exclusive stays false", async () => {
    const engine = await freshEngine();
    const pair = elements();
    engine.attach(pair);
    engine.setDirectMode(true);
    engine.setSourceSampleRate(48_000, OPUS);
    const sink = mockSink({
      active: true,
      exclusive: false,
      format: { sample_rate: 48000, channels: 2, container_bits: 32, valid_bits: 24, float: false },
      error: null,
    });
    sink.feed.mockResolvedValue({
      active: true, exclusive: false,
      format: { sample_rate: 48000, channels: 2, container_bits: 32, valid_bits: 24, float: false },
      error: null, underrun_frames: 0, queued_frames: 0, pending_device_frames: 0,
    });
    engine.setNativeSink(sink);
    await engine.play();
    expect(sink.open).toHaveBeenCalledWith(48000, 2);
    expect(engine.getNativeState()).toMatchObject({ engaged: true, exclusive: false, error: null });
    // The tap still feeds it: the source feeds the tap, not the mixer.
    const tap = workletNodes[0]!;
    tap.port.onmessage?.({ data: { type: "pcm", samples: new Float32Array([0.25, -0.25]) } });
    await vi.waitFor(() => expect(sink.feed).toHaveBeenCalledTimes(1));
    await engine.dispose();
  });

  it("feeds tapped samples to the engine as bytes", async () => {
    const { engine, sink } = await setupDirect();
    const tap = workletNodes[0]!;
    const samples = new Float32Array([0.25, -0.25, 0.5, -0.5]);
    tap.port.onmessage?.({ data: { type: "pcm", samples } });
    await vi.waitFor(() => expect(sink.feed).toHaveBeenCalledTimes(1));
    const [pcm, rate, channels] = sink.feed.mock.calls[0]! as unknown as [Uint8Array, number, number];
    expect(rate).toBe(48000);
    expect(channels).toBe(2);
    expect(pcm.length).toBe(16);
    const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    expect(view.getFloat32(0, true)).toBeCloseTo(0.25);
    expect(view.getFloat32(4, true)).toBeCloseTo(-0.25);
    await engine.dispose();
  });

  it("never touches the native sink for an AAC track", async () => {
    const engine = await freshEngine();
    const pair = elements();
    engine.attach(pair);
    engine.setDirectMode(true);
    engine.setSourceSampleRate(44_100, AAC);
    const sink = mockSink();
    engine.setNativeSink(sink);
    await engine.play();
    expect(sink.open).not.toHaveBeenCalled();
    expect(contexts.length).toBe(0);
    await engine.dispose();
  });

  it("never touches the native sink when Direct mode is off", async () => {
    const engine = await freshEngine();
    const pair = elements();
    engine.attach(pair);
    engine.setDirectMode(false);
    engine.setSourceSampleRate(48_000, OPUS);
    const sink = mockSink();
    engine.setNativeSink(sink);
    await engine.play();
    expect(sink.open).not.toHaveBeenCalled();
    await engine.dispose();
  });

  it("a failed open still plays through the mixer, with the reason recorded", async () => {
    const engine = await freshEngine();
    const pair = elements();
    engine.attach(pair);
    engine.setDirectMode(true);
    engine.setSourceSampleRate(48_000, OPUS);
    const sink = mockSink({ active: false, exclusive: false, format: null, error: "device busy" });
    engine.setNativeSink(sink);
    await engine.play();
    expect(pair[0].play).toHaveBeenCalled();
    expect(engine.getNativeState()).toMatchObject({ engaged: false, error: "device busy" });
    // The tap is detached: the source goes straight to the mixer.
    const ctx = contexts[0]!;
    expect(ctx.sources[0]!.connect).toHaveBeenCalledWith(ctx.destination);
    await engine.dispose();
  });

  it("seek re-opens the stream so pre-seek samples never play", async () => {
    const { engine, sink } = await setupDirect();
    engine.seek(30);
    await vi.waitFor(() => expect(sink.open).toHaveBeenCalledTimes(2));
    expect(sink.close).toHaveBeenCalledTimes(1);
    await engine.dispose();
  });

  it("stop and pause close the stream; the next play re-opens", async () => {
    const { engine, sink } = await setupDirect();
    engine.pause();
    await vi.waitFor(() => expect(sink.close).toHaveBeenCalledTimes(1));
    await engine.play();
    expect(sink.open).toHaveBeenCalledTimes(2);
    engine.stop();
    await vi.waitFor(() => expect(sink.close).toHaveBeenCalledTimes(2));
    await engine.dispose();
  });

  it("three failed feeds detach to the mixer and record the error", async () => {
    const { engine, sink } = await setupDirect();
    sink.feed.mockRejectedValue(new Error("invoke failed"));
    const tap = workletNodes[0]!;
    const samples = new Float32Array(256);
    for (let i = 0; i < 3; i += 1) {
      tap.port.onmessage?.({ data: { type: "pcm", samples } });
      await vi.waitFor(() => expect(sink.feed).toHaveBeenCalledTimes(i + 1));
    }
    await vi.waitFor(() => expect(sink.close).toHaveBeenCalledTimes(1));
    const ctx = contexts[0]!;
    expect(ctx.sources[0]!.connect).toHaveBeenCalledWith(ctx.destination);
    expect(engine.getNativeState()).toMatchObject({ engaged: false });
    expect(engine.getNativeState().error).toContain("invoke failed");
    await engine.dispose();
  });

  const QUEUE_FULL = new Error("queue full; retry after output consumes frames");
  const feedStatus = (over: Partial<{ queued_frames: number; underrun_frames: number; pending_device_frames: number }> = {}) => ({
    active: true, exclusive: true,
    format: { sample_rate: 48000, channels: 2, container_bits: 32, valid_bits: 24, float: false },
    error: null, underrun_frames: 0, queued_frames: 0, pending_device_frames: 0,
    ...over,
  });

  async function driveChunks(tap: FakeWorkletNode, sink: ReturnType<typeof mockSink>, count: number, alreadyFed: number) {
    const samples = new Float32Array(256);
    for (let i = 0; i < count; i += 1) {
      tap.port.onmessage?.({ data: { type: "pcm", samples } });
      await vi.waitFor(() => expect(sink.feed).toHaveBeenCalledTimes(alreadyFed + i + 1));
    }
    // Let the in-flight feed promises settle before asserting on the latch.
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  it("queue-full before the stream ever consumes is backpressure: no detach, no error, inside the ride-out window", async () => {
    const { engine, sink } = await setupDirect();
    // The queue climbs (feeds accepted, nothing drained), then fills.
    sink.feed
      .mockResolvedValueOnce(feedStatus({ queued_frames: 8192 }))
      .mockResolvedValueOnce(feedStatus({ queued_frames: 16384 }))
      .mockRejectedValue(QUEUE_FULL);
    const tap = workletNodes[0]!;
    // Two accepted chunks plus five queue-full rejections — far past the
    // old 3-strike latch, which would have destroyed the stream at ~2.5 s.
    await driveChunks(tap, sink, 7, 0);
    expect(sink.close).not.toHaveBeenCalled();
    expect(engine.getNativeState()).toMatchObject({ engaged: true, error: null });
    // And when the link lands, feeding simply resumes.
    sink.feed.mockResolvedValue(feedStatus({ queued_frames: 8192 }));
    await driveChunks(tap, sink, 1, 7);
    expect(sink.close).not.toHaveBeenCalled();
    expect(engine.getNativeState()).toMatchObject({ engaged: true, error: null });
    await engine.dispose();
  });

  it("consumption mid-window restores strike semantics: later queue-fulls detach", async () => {
    const { engine, sink } = await setupDirect();
    sink.feed
      .mockResolvedValueOnce(feedStatus({ queued_frames: 16384 }))
      // queued_frames fell below the peak: the queue drained — consumed.
      .mockResolvedValueOnce(feedStatus({ queued_frames: 8192 }))
      .mockRejectedValue(QUEUE_FULL);
    const tap = workletNodes[0]!;
    await driveChunks(tap, sink, 2, 0);
    expect(engine.getNativeState()).toMatchObject({ engaged: true, error: null });
    await driveChunks(tap, sink, 3, 2);
    await vi.waitFor(() => expect(sink.close).toHaveBeenCalledTimes(1));
    expect(engine.getNativeState()).toMatchObject({ engaged: false });
    expect(engine.getNativeState().error).toContain("queue full");
    await engine.dispose();
  });

  it("an underrun report also marks consumption: later failures detach as before", async () => {
    const { engine, sink } = await setupDirect();
    sink.feed
      .mockResolvedValueOnce(feedStatus({ underrun_frames: 512 }))
      .mockRejectedValue(QUEUE_FULL);
    const tap = workletNodes[0]!;
    await driveChunks(tap, sink, 1, 0);
    await driveChunks(tap, sink, 3, 1);
    await vi.waitFor(() => expect(sink.close).toHaveBeenCalledTimes(1));
    expect(engine.getNativeState()).toMatchObject({ engaged: false });
    expect(engine.getNativeState().error).toContain("queue full");
    await engine.dispose();
  });

  it("the ride-out is bounded: queue-fulls after the window count as strikes and detach with the honest error", async () => {
    let nowMs = 0;
    const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    try {
      const { engine, sink } = await setupDirect();
      sink.feed.mockRejectedValue(QUEUE_FULL);
      const tap = workletNodes[0]!;
      // Inside the window: ridden out, no strikes, no error surfaced.
      nowMs = 1_000;
      await driveChunks(tap, sink, 3, 0);
      expect(sink.close).not.toHaveBeenCalled();
      expect(engine.getNativeState()).toMatchObject({ engaged: true, error: null });
      // Past 30 s with zero consumption: the existing failure path applies.
      nowMs = 31_000;
      await driveChunks(tap, sink, 3, 3);
      await vi.waitFor(() => expect(sink.close).toHaveBeenCalledTimes(1));
      expect(engine.getNativeState()).toMatchObject({ engaged: false });
      expect(engine.getNativeState().error).toContain("queue full");
      await engine.dispose();
    } finally {
      nowSpy.mockRestore();
    }
  });

describe("musicAudioEngine native EQ ownership (Step E)", () => {
  const SPEC: EqGraphSpec = {
    enabled: true,
    preampDb: -3,
    bands: [{ frequency: 1000, gain: 6, q: 1, type: "PEAK", enabled: true }],
    bassBoostDb: 0,
  };
  const SPEC2: EqGraphSpec = {
    enabled: true,
    preampDb: -1,
    bands: [{ frequency: 200, gain: 4, q: 0.707, type: "LOW_SHELF", enabled: true }],
    bassBoostDb: 0,
  };
  const CURVE = {
    preampDb: -3,
    bands: [{ frequency: 1000, gain: 6, q: 1, type: "PEAK", enabled: true }],
  };
  const CURVE2 = {
    preampDb: -1,
    bands: [{ frequency: 200, gain: 4, q: 0.707, type: "LOW_SHELF", enabled: true }],
  };

  it("pushes the stored curve to the engine DSP on engage; the WebAudio chain never applies it", async () => {
    const engine = await freshEngine();
    // The engine was imported after a module reset, so its EqChain is
    // the fresh module's class — spy on that one, not the static import.
    const { EqChain } = await import("./eqChain");
    const applySpy = vi.spyOn(EqChain.prototype, "apply");
    const pair = elements();
    engine.attach(pair);
    engine.setDirectMode(true);
    engine.setSourceSampleRate(48_000, OPUS);
    const sink = mockSink();
    engine.setNativeSink(sink);
    engine.setEq(SPEC, true);
    await engine.play();
    // The curve stored before play is pushed when the native stream opens.
    await vi.waitFor(() => expect(sink.setEq).toHaveBeenCalledWith(CURVE));
    expect(applySpy).not.toHaveBeenCalled();
    // A change while native owns the path goes to the engine only.
    engine.setEq(SPEC2, true);
    await vi.waitFor(() => expect(sink.setEq).toHaveBeenCalledWith(CURVE2));
    expect(sink.setEq).toHaveBeenCalledTimes(2);
    expect(applySpy).not.toHaveBeenCalled();
    applySpy.mockRestore();
    await engine.dispose();
  });

  it("hands the EQ back to the WebAudio chain when the native path detaches", async () => {
    const engine = await freshEngine();
    const pair = elements();
    engine.attach(pair);
    // Build the WebAudio graph first (Direct off): the chain exists and
    // holds SPEC, so the detach-time re-assert is observable.
    engine.setDirectMode(false);
    engine.setEq(SPEC, true);
    const { EqChain } = await import("./eqChain");
    const applySpy = vi.spyOn(EqChain.prototype, "apply");
    engine.setSourceSampleRate(48_000, OPUS);
    const sink = mockSink();
    engine.setNativeSink(sink);
    engine.setDirectMode(true);
    await engine.play();
    await vi.waitFor(() => expect(sink.setEq).toHaveBeenCalledWith(CURVE));
    // While native owns it, a change goes to the engine only.
    engine.setEq(SPEC2, true);
    await vi.waitFor(() => expect(sink.setEq).toHaveBeenCalledWith(CURVE2));
    expect(applySpy).not.toHaveBeenCalled();
    // Three failed feeds detach to the mixer: the chain takes the EQ
    // back with the CURRENT spec — the one it never saw while native
    // owned the path. Exactly one owner at every moment.
    sink.feed.mockRejectedValue(new Error("invoke failed"));
    const tap = workletNodes[0]!;
    const samples = new Float32Array(256);
    for (let i = 0; i < 3; i += 1) {
      tap.port.onmessage?.({ data: { type: "pcm", samples } });
      await vi.waitFor(() => expect(sink.feed).toHaveBeenCalledTimes(i + 1));
    }
    await vi.waitFor(() => expect(applySpy).toHaveBeenCalledWith(SPEC2));
    expect(engine.getNativeState()).toMatchObject({ engaged: false });
    applySpy.mockRestore();
    await engine.dispose();
  });
});
});
