import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { graphSpec, EQ_GRAPH_OFF } from "./eq/graphPlan";
import { defaultEqState, selectPreset } from "./eq/stateOps";
import { musicAudioEngine } from "./musicAudioEngine";

const platform = vi.hoisted(() => ({ macos: false }));
vi.mock("../platform", () => ({
  IS_LINUX_RUNTIME: false,
  get IS_MACOS_RUNTIME() {
    return platform.macos;
  },
}));

// A minimal WebAudio stand-in: enough to see which nodes exist and what they were told.
class FakeParam {
  private activeCurve: { start: number; end: number } | null = null;
  constructor(public value = 0) {}
  setTargetAtTime = vi.fn((value: number) => {
    this.value = value;
  });
  setValueAtTime = vi.fn((value: number, time = 0) => {
    if (this.activeCurve && time >= this.activeCurve.start && time < this.activeCurve.end) {
      throw new DOMException("setValueAtTime overlaps setValueCurveAtTime", "NotSupportedError");
    }
    this.value = value;
  });
  cancelScheduledValues = vi.fn((cancelTime: number) => {
    if (this.activeCurve && this.activeCurve.start >= cancelTime) this.activeCurve = null;
  });
  setValueCurveAtTime = vi.fn((curve: Float32Array, start: number, seconds: number) => {
    if (this.activeCurve && start < this.activeCurve.end) {
      throw new DOMException("setValueCurveAtTime overlaps setValueCurveAtTime", "NotSupportedError");
    }
    this.activeCurve = { start, end: start + seconds };
    this.value = curve[curve.length - 1] ?? this.value;
  });
}
class FakeNode {
  connect = vi.fn((node: unknown) => node);
  disconnect = vi.fn();
}
class FakeGain extends FakeNode {
  gain = new FakeParam(1);
}
class FakeBiquad extends FakeNode {
  type = "lowpass";
  frequency = new FakeParam(350);
  Q = new FakeParam(1);
  gain = new FakeParam(0);
}
class FakeShaper extends FakeNode {
  curve: Float32Array | null = null;
}
class FakeDynamics extends FakeNode {
  threshold = new FakeParam(0);
  ratio = new FakeParam(1);
  knee = new FakeParam(0);
  attack = new FakeParam(0);
  release = new FakeParam(0);
}
class FakePanner extends FakeNode {
  pan = new FakeParam(0);
}
class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  getFloatTimeDomainData(_array: Float32Array) {}
}

const contexts: FakeContext[] = [];
class FakeContext extends EventTarget {
  state: AudioContextState = "running";
  currentTime = 0;
  sampleRate = 48_000;
  destination = new FakeNode();
  biquads: FakeBiquad[] = [];
  gains: FakeGain[] = [];
  sources: HTMLMediaElement[] = [];
  resume = vi.fn(async () => {
    this.state = "running";
  });
  constructor() {
    super();
    contexts.push(this);
  }
  createGain() {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  createBiquadFilter() {
    const f = new FakeBiquad();
    this.biquads.push(f);
    return f;
  }
  createWaveShaper() {
    return new FakeShaper();
  }
  createDynamicsCompressor() {
    return new FakeDynamics();
  }
  createStereoPanner() {
    return new FakePanner();
  }
  createAnalyser() {
    return new FakeAnalyser();
  }
  createMediaElementSource(el: HTMLMediaElement) {
    this.sources.push(el);
    return new FakeNode();
  }
}

const elements = (): [HTMLAudioElement, HTMLAudioElement] => {
  const pair = [document.createElement("audio"), document.createElement("audio")] as [
    HTMLAudioElement,
    HTMLAudioElement,
  ];
  for (const el of pair) {
    el.load = vi.fn();
    el.pause = vi.fn();
    el.play = vi.fn(async () => {});
  }
  return pair;
};

const rock = graphSpec(selectPreset(defaultEqState(), "builtin:rock"), false);

// The engine is a singleton that keeps its context, so tests share the last one made.
const lastContext = () => contexts[contexts.length - 1]!;

beforeEach(() => {
  vi.stubGlobal("AudioContext", FakeContext);
});

afterEach(() => {
  platform.macos = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("music EQ graph", () => {
  it("plays straight from the elements until the equalizer changes the sound", () => {
    const pair = elements();
    musicAudioEngine.attach(pair);
    musicAudioEngine.setEq(EQ_GRAPH_OFF, false);
    musicAudioEngine.setVolume(0.5);
    musicAudioEngine.setLoudness(6, true);

    expect(contexts).toHaveLength(0);
    // Half way on the slider is a quarter of the gain, and 6 dB over the target halves it again.
    expect(pair[0].volume).toBeCloseTo(0.125, 2);
    expect(musicAudioEngine.isEqAvailable()).toBe(true);
  });

  it("builds one chain of 20 filters plus bass boost on play, and keeps it through a gapless swap", async () => {
    const pair = elements();
    musicAudioEngine.attach(pair);
    musicAudioEngine.setEq(rock, true);
    // Nothing is playing yet: the context waits for the play that a click starts.
    expect(contexts).toHaveLength(0);
    await musicAudioEngine.play();

    const ctx = lastContext();
    expect(ctx.sources).toEqual(pair);
    expect(ctx.biquads).toHaveLength(21);
    expect(ctx.biquads[0]!.gain.value).toBe(rock.bands[0]!.gain);
    expect(ctx.biquads[5]!.gain.value).toBe(0);

    await musicAudioEngine.load("http://127.0.0.1/stream/a", null);
    musicAudioEngine.preload("b", "http://127.0.0.1/stream/b", null, null);
    Object.defineProperty(pair[1], "readyState", { value: HTMLMediaElement.HAVE_FUTURE_DATA, configurable: true });
    expect(musicAudioEngine.activatePreloaded("b")).toBe(true);

    // No new sources or filters: the swap only changes which element is heard.
    expect(ctx.sources).toHaveLength(2);
    expect(ctx.biquads).toHaveLength(21);
    expect(ctx.biquads[0]!.gain.value).toBe(rock.bands[0]!.gain);

    musicAudioEngine.setEq(EQ_GRAPH_OFF, false);
    expect(ctx.biquads.every((f) => f.gain.value === 0)).toBe(true);
  });

  it("asks for AAC on macOS whatever the equalizer does, and keeps a WebM song on the element's volume", async () => {
    platform.macos = true;
    const pair = elements();
    musicAudioEngine.attach(pair);
    musicAudioEngine.setEq(EQ_GRAPH_OFF, false);
    expect(musicAudioEngine.wantsAac()).toBe(true);
    musicAudioEngine.setEq(rock, true);

    await musicAudioEngine.load("http://127.0.0.1/stream/opus", 'audio/webm; codecs="opus"');
    await musicAudioEngine.play();
    musicAudioEngine.setLoudness(null, true);
    musicAudioEngine.setVolume(0.5);
    expect(pair[0].volume).toBeCloseTo(0.25, 2);

    await musicAudioEngine.load("http://127.0.0.1/stream/aac", 'audio/mp4; codecs="mp4a.40.2"');
    expect(pair[0].volume).toBe(1);
  });

  it("starts the element even when the context will not resume", async () => {
    vi.useFakeTimers();
    const pair = elements();
    musicAudioEngine.attach(pair);
    musicAudioEngine.setEq(rock, true);
    await musicAudioEngine.play();
    const ctx = lastContext();
    ctx.state = "suspended";
    ctx.resume.mockImplementation(() => new Promise(() => {}));

    const started = musicAudioEngine.play();
    await vi.advanceTimersByTimeAsync(500);
    await started;
    expect(pair[0].play).toHaveBeenCalled();
  });

  it("resumes the context when the system suspends it mid-song", () => {
    const pair = elements();
    musicAudioEngine.attach(pair);
    Object.defineProperty(pair[0], "paused", { value: false, configurable: true });
    // Turned on while a song plays, the graph is built at once.
    musicAudioEngine.setEq(rock, true);
    const ctx = lastContext();
    expect(ctx.sources).toContain(pair[0]);

    ctx.state = "suspended";
    ctx.dispatchEvent(new Event("statechange"));
    expect(ctx.resume).toHaveBeenCalled();
  });

  it("crossfades into a buffered song on the audio clock, then empties the one that ended", async () => {
    vi.useFakeTimers();
    const pair = elements();
    musicAudioEngine.attach(pair);
    Object.defineProperty(pair[0], "paused", { value: false, configurable: true });
    musicAudioEngine.setCrossfadeEnabled(true);
    const ctx = lastContext();
    await musicAudioEngine.load("http://127.0.0.1/stream/a", null);
    musicAudioEngine.preload("b", "http://127.0.0.1/stream/b", null, null);
    Object.defineProperty(pair[1], "readyState", { value: HTMLMediaElement.HAVE_FUTURE_DATA, configurable: true });

    musicAudioEngine.armCrossfade(4);
    expect(musicAudioEngine.activatePreloaded("b")).toBe(true);

    expect(musicAudioEngine.getActiveElement()).toBe(pair[1]);
    expect(pair[0].getAttribute("src")).toBe("http://127.0.0.1/stream/a");
    const fades = ctx.gains.filter((g) => g.gain.setValueCurveAtTime.mock.calls.length > 0);
    expect(fades).toHaveLength(2);
    expect(fades.every((g) => g.gain.setValueCurveAtTime.mock.calls[0]![2] === 4)).toBe(true);

    await vi.advanceTimersByTimeAsync(4_100);
    expect(pair[0].getAttribute("src")).toBeNull();
    musicAudioEngine.setCrossfadeEnabled(false);
  });
});

describe("crossfade without WebAudio", () => {
  it("steps the two elements' volume instead", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("AudioContext", undefined);
    vi.resetModules();
    const { musicAudioEngine: engine } = await import("./musicAudioEngine");
    const pair = elements();
    engine.attach(pair);
    engine.setCrossfadeEnabled(true);
    expect(engine.isEqAvailable()).toBe(false);

    await engine.load("http://127.0.0.1/stream/a", null);
    engine.preload("b", "http://127.0.0.1/stream/b", null, null);
    Object.defineProperty(pair[1], "readyState", { value: HTMLMediaElement.HAVE_FUTURE_DATA, configurable: true });
    Object.defineProperty(pair[0], "paused", { value: false, configurable: true });
    engine.armCrossfade(2);
    engine.activatePreloaded("b");

    expect(pair[1].volume).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(pair[0].volume).toBeGreaterThan(0.6);
    expect(pair[0].volume).toBeLessThan(0.8);
    expect(pair[1].volume).toBeCloseTo(pair[0].volume, 1);
    await vi.advanceTimersByTimeAsync(1_200);
    expect(pair[1].volume).toBe(1);
    expect(pair[0].getAttribute("src")).toBeNull();
  });

  async function fadingEngine() {
    vi.useFakeTimers();
    vi.stubGlobal("AudioContext", undefined);
    vi.resetModules();
    const { musicAudioEngine: engine } = await import("./musicAudioEngine");
    const pair = elements();
    engine.attach(pair);
    engine.setCrossfadeEnabled(true);
    await engine.load("http://127.0.0.1/stream/a", null);
    engine.preload("b", "http://127.0.0.1/stream/b", null, null);
    Object.defineProperty(pair[1], "readyState", { value: HTMLMediaElement.HAVE_FUTURE_DATA, configurable: true });
    Object.defineProperty(pair[0], "paused", { value: false, configurable: true });
    engine.armCrossfade(2);
    engine.activatePreloaded("b");
    return { engine, pair };
  }

  it("buffers a song asked for during a fade once the fade has run its course", async () => {
    const { engine, pair } = await fadingEngine();
    engine.preload("c", "http://127.0.0.1/stream/c", null, null);
    expect(engine.hasPreloaded("c")).toBe(false);
    expect(pair[0].getAttribute("src")).toBe("http://127.0.0.1/stream/a");
    await vi.advanceTimersByTimeAsync(2_200);
    expect(engine.hasPreloaded("c")).toBe(true);
    expect(pair[0].getAttribute("src")).toBe("http://127.0.0.1/stream/c");
  });

  it("forgets that song if the queue changes before the fade ends", async () => {
    const { engine, pair } = await fadingEngine();
    engine.preload("c", "http://127.0.0.1/stream/c", null, null);
    engine.clearPreload();
    await vi.advanceTimersByTimeAsync(2_200);
    expect(engine.hasPreloaded("c")).toBe(false);
    expect(pair[0].getAttribute("src")).toBeNull();
  });
});

describe("visualizer analyser", () => {
  it("engages the WebAudio graph and exposes an analyser when the visualizer is enabled even with EQ, crossfade, and processing off", async () => {
    vi.resetModules();
    const { MusicAudioEngine } = await import("./musicAudioEngine");
    const engine = new MusicAudioEngine();
    const pair = elements();
    engine.attach(pair);
    Object.defineProperty(pair[0], "paused", { value: false, configurable: true });

    expect(engine.getAnalyser()).toBeNull();

    engine.setVisualizerEnabled(true);
    expect(engine.getAnalyser()).not.toBeNull();

    await engine.dispose();
  });

  it("also builds the analyser on play when the visualizer was enabled before playback started", async () => {
    vi.resetModules();
    const { MusicAudioEngine } = await import("./musicAudioEngine");
    const engine = new MusicAudioEngine();
    const pair = elements();
    engine.attach(pair);

    engine.setVisualizerEnabled(true);
    expect(engine.getAnalyser()).toBeNull();

    await engine.play();
    expect(engine.getAnalyser()).not.toBeNull();

    await engine.dispose();
  });
});

describe("crossfade 10s ramp & EQ-toggle stream continuity", () => {
  it("completes a 10s WebAudio crossfade without leaving either slot gain stuck at 0", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { MusicAudioEngine } = await import("./musicAudioEngine");
    const engine = new MusicAudioEngine();
    const pair = elements();
    engine.attach(pair);
    Object.defineProperty(pair[0], "paused", { value: false, configurable: true });
    Object.defineProperty(pair[1], "readyState", { value: HTMLMediaElement.HAVE_FUTURE_DATA, configurable: true });

    engine.setCrossfadeEnabled(true);
    const ctx = lastContext();
    ctx.currentTime = 1;

    await engine.load("http://127.0.0.1/stream/a", 'audio/webm; codecs="opus"');
    engine.preload("b", "http://127.0.0.1/stream/b", null, 'audio/webm; codecs="opus"');

    engine.armCrossfade(10);
    expect(engine.activatePreloaded("b")).toBe(true);

    const fades = ctx.gains.filter((g) => g.gain.setValueCurveAtTime.mock.calls.length > 0);
    expect(fades).toHaveLength(2);
    const [outGain, inGain] = fades;
    const outCurve = outGain!.gain.setValueCurveAtTime.mock.calls[0]![0] as Float32Array;
    const inCurve = inGain!.gain.setValueCurveAtTime.mock.calls[0]![0] as Float32Array;
    expect(outCurve[0]).toBeCloseTo(1, 5);
    expect(outCurve[outCurve.length - 1]).toBeCloseTo(0, 5);
    expect(inCurve[0]).toBeCloseTo(0, 5);
    expect(inCurve[inCurve.length - 1]).toBeCloseTo(1, 5);

    // Simulate slight audio-clock lag when the 10s wall-clock finish timer fires:
    // ctx.currentTime is still inside [1, 11] — resetFade must cancel from 0 and restore both gains to 1.
    ctx.currentTime = 10.95;
    await vi.advanceTimersByTimeAsync(10_100);

    expect(pair[0].getAttribute("src")).toBeNull();
    expect(outGain!.gain.value).toBe(1);
    expect(inGain!.gain.value).toBe(1);

    // Next track on the recycled slot (pair[0]) is also audible at gain 1.
    engine.preload("c", "http://127.0.0.1/stream/c", null, 'audio/webm; codecs="opus"');
    Object.defineProperty(pair[0], "readyState", { value: HTMLMediaElement.HAVE_FUTURE_DATA, configurable: true });
    expect(engine.activatePreloaded("c")).toBe(true);
    expect(outGain!.gain.value).toBe(1);
    expect(inGain!.gain.value).toBe(1);

    await engine.dispose();
  });

  it("restores fadeGain to 1 after a 10s solo fadeThrough when the next track activates", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { MusicAudioEngine } = await import("./musicAudioEngine");
    const engine = new MusicAudioEngine();
    const pair = elements();
    engine.attach(pair);
    Object.defineProperty(pair[0], "paused", { value: false, configurable: true });

    engine.setCrossfadeEnabled(true);
    const ctx = lastContext();
    ctx.currentTime = 0;

    await engine.load("http://127.0.0.1/stream/a", 'audio/webm; codecs="opus"');
    engine.fadeThrough(10);

    const fades = ctx.gains.filter((g) => g.gain.setValueCurveAtTime.mock.calls.length > 0);
    expect(fades).toHaveLength(1);
    expect(fades[0]!.gain.value).toBeCloseTo(0, 5);

    // Track finishes fading and swaps to preloaded next track (without armed crossfade).
    engine.preload("b", "http://127.0.0.1/stream/b", null, 'audio/webm; codecs="opus"');
    Object.defineProperty(pair[1], "readyState", { value: HTMLMediaElement.HAVE_FUTURE_DATA, configurable: true });
    ctx.currentTime = 9.9;
    expect(engine.activatePreloaded("b")).toBe(true);

    // Released slot 0 must be restored to 1, never left stuck at 0.
    expect(fades[0]!.gain.value).toBe(1);

    // Incoming slot 1 fades in quickly once playing and lands at 1.
    pair[1].dispatchEvent(new Event("playing"));
    ctx.currentTime = 10.5;
    await vi.advanceTimersByTimeAsync(500);
    const allFades = ctx.gains.filter((g) => g.gain.setValueCurveAtTime.mock.calls.length > 0);
    expect(allFades.every((g) => g.gain.value === 1)).toBe(true);

    await engine.dispose();
  });

  it("resumes a suspended context when EQ is toggled ON, and keeps context running when last graph feature turns OFF", async () => {
    vi.resetModules();
    const { MusicAudioEngine } = await import("./musicAudioEngine");
    const engine = new MusicAudioEngine();
    const pair = elements();
    engine.attach(pair);
    Object.defineProperty(pair[0], "paused", { value: false, configurable: true });

    // EQ on builds the graph; simulate a context that starts suspended and verify resume is called.
    const origCtor = FakeContext;
    class SuspendedStartContext extends origCtor {
      override state: AudioContextState = "suspended";
    }
    vi.stubGlobal("AudioContext", SuspendedStartContext);

    engine.setEq(rock, true);
    const ctx = lastContext();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe("running");

    // Simulate context becoming suspended mid-playback, then toggling EQ (the last graph feature) OFF:
    // because the element is already routed through WebAudio, context must resume instead of silencing the stream.
    ctx.state = "suspended";
    engine.setEq(EQ_GRAPH_OFF, false);
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    expect(ctx.state).toBe("running");
    expect(ctx.biquads.every((f) => f.gain.value === 0)).toBe(true);

    // Toggling EQ back ON while suspended must also verify context resumed.
    ctx.state = "suspended";
    engine.setEq(rock, true);
    expect(ctx.resume).toHaveBeenCalledTimes(3);
    expect(ctx.state).toBe("running");

    await engine.dispose();
  });
});
