import { logToBackend } from "../diagnostics";
import { IS_LINUX_RUNTIME } from "../platform";
import { createAudioContext, keepRunning, resumeWithin, suspendAfterIdle } from "./audioContext";
import { AUDIO_DELAY_MAX_SECONDS, clampAudioDelayMs } from "./audioDelay";
import { EQ_GRAPH_OFF, type EqGraphSpec } from "./eq/graphPlan";
import { EqChain, RAMP_TIME_CONSTANT } from "./eqChain";
import { probeMediaElementRouting } from "./webAudioProbe";

// One context for every video player in this window; each player keeps its own chain.
let sharedContext: AudioContext | null = null;
let routingWorks: Promise<boolean | null> | null = null;
// WebAudio failed or kept delivering silence in this window: video plays from its elements alone.
// WebKitGTK starts there and stays there. It taps a routed element with a sink that does not
// follow the clock (AudioSourceProviderGStreamer: `"sync", FALSE`), about a second ahead of the
// sound. Measured on 2.52.6: the element's clock reads that second ahead, so the separate audio is
// kept out of step with the picture; the second plays on after a pause; and a routed element is
// never released, so each one a player drops leaves its decoder, threads and open files behind
// until the web process runs out of them.
let unavailable = IS_LINUX_RUNTIME;
// One silent self-test can be a device waking up or a busy start, so only a run of them turns
// the equalizer and Volume boost off.
const SILENT_RESULTS_BEFORE_OFF = 3;
let silentResults = 0;
const routedElements = new Set<HTMLMediaElement>();
/** Cancels the pending idle suspend when a video plays again. */
let cancelIdleSuspend: (() => void) | null = null;

/** Suspends the shared video context once no routed element is playing (fixes batch #4). */
function armVideoIdleSuspend(): void {
  if (cancelIdleSuspend || !sharedContext) return;
  cancelIdleSuspend = suspendAfterIdle(sharedContext, () =>
    [...routedElements].some((el) => !el.paused),
  );
}

function cancelVideoIdleSuspend(): void {
  if (cancelIdleSuspend) { cancelIdleSuspend(); cancelIdleSuspend = null; }
}

const liveEngines = new Set<MediaEqEngine>();
const availabilityListeners = new Set<() => void>();

function setUnavailable(next: boolean): void {
  if (unavailable === next) return;
  unavailable = next;
  for (const listener of availabilityListeners) listener();
}

const errorText = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

function videoContext(): AudioContext | null {
  if (!sharedContext) {
    try {
      sharedContext = createAudioContext();
    } catch (error) {
      void logToBackend("warn", "video equalizer: could not create an AudioContext", { error: errorText(error) });
      return null;
    }
    if (sharedContext) keepRunning(sharedContext, () => [...routedElements].some((el) => !el.paused));
  }
  return sharedContext;
}

/**
 * Runs the routing self-test once per window. A test that could not run, or that heard silence
 * fewer than three times in a row, is tried again on the next play.
 */
function checkRouting(ctx: AudioContext): Promise<boolean | null> {
  routingWorks ??= probeMediaElementRouting(ctx).then(({ works, peak, waitedMs }) => {
    if (works === true) silentResults = 0;
    if (works !== true) routingWorks = null;
    if (works === false) {
      silentResults += 1;
      const off = silentResults >= SILENT_RESULTS_BEFORE_OFF;
      void logToBackend("warn", "video equalizer: WebAudio returned silence from a media element", {
        state: ctx.state,
        sampleRate: ctx.sampleRate,
        peak,
        waitedMs,
        silentResults,
        off,
      });
      if (off) setUnavailable(true);
    }
    return works;
  });
  return routingWorks;
}

/**
 * The equalizer for one video player: its <video> element and the separate <audio> element
 * adaptive playback uses. Elements are routed through WebAudio only once the equalizer changes
 * the sound or the volume goes above 100%, and each gets its source node exactly once in its life,
 * as WebAudio requires.
 */
export class MediaEqEngine {
  private chain: EqChain | null = null;
  private elements: HTMLMediaElement[] = [];
  private sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private watched = new WeakSet<HTMLMediaElement>();
  private spec: EqGraphSpec = EQ_GRAPH_OFF;
  private eqEngaged = false;
  private boost = 1;
  private routing = false;
  /** Lip-sync delay for the video element's own sound, milliseconds (positive only). */
  private delayMs = 0;
  /** elements[0]: only the video element's sound goes through the delay node. */
  private videoElement: HTMLMediaElement | null = null;
  private delayNode: DelayNode | null = null;
  private videoDelayed = false;
  // Elements WebAudio refused; each plays on its own and is not tried again.
  private refused = new WeakSet<HTMLMediaElement>();

  constructor() {
    liveEngines.add(this);
  }

  private get engaged(): boolean {
    return this.eqEngaged || this.boost > 1 || this.delayMs > 0;
  }

  /** The player's current media elements; an element that left is let go. */
  setElements(elements: (HTMLMediaElement | null)[]): void {
    const next = elements.filter((el): el is HTMLMediaElement => el !== null);
    for (const el of this.elements) {
      if (next.includes(el)) continue;
      this.sources.get(el)?.disconnect();
      routedElements.delete(el);
      if (el === this.videoElement) this.videoDelayed = false;
    }
    this.elements = next;
    this.videoElement = next[0] ?? null;
    for (const el of next) {
      if (this.watched.has(el)) continue;
      this.watched.add(el);
      // A routed element needs its context running; one not routed yet gets another chance,
      // since the self-test needs a context the webview lets run.
      el.addEventListener("play", () => {
        cancelVideoIdleSuspend();
        if (routedElements.has(el) && sharedContext) void resumeWithin(sharedContext);
        else if (this.engaged) void this.route();
      });
      // Nothing playing any more: let the shared context go idle (fixes batch #4).
      el.addEventListener("pause", armVideoIdleSuspend);
      el.addEventListener("ended", armVideoIdleSuspend);
    }
    this.routeIfEngaged();
  }

  setEq(spec: EqGraphSpec, engaged: boolean): void {
    this.spec = spec;
    this.eqEngaged = engaged;
    this.routeIfEngaged();
    this.chain?.apply(spec);
  }

  setBoost(gain: number): void {
    this.boost = gain;
    this.routeIfEngaged();
    this.chain?.setBoost(gain);
  }

  /**
   * Lip-sync delay for the video element's own sound. Only the positive half
   * applies here — a DelayNode cannot play audio early. A negative delay is
   * the clock offset's job (the separate audio element); it clamps to 0 for
   * this node so the two mechanisms never fight, and 0 bypasses the node
   * entirely instead of leaving a zero-delay node in the path.
   */
  setDelay(ms: number): void {
    const next = Math.max(0, clampAudioDelayMs(ms));
    if (next === this.delayMs) return;
    this.delayMs = next;
    if (this.delayNode && sharedContext) {
      this.delayNode.delayTime.setTargetAtTime(this.delayMs / 1000, sharedContext.currentTime, RAMP_TIME_CONSTANT);
    }
    if (this.engaged) void this.route();
    this.rewireVideoDelay();
  }

  /** Moves the video source between the delay node and the chain input after a delay change. */
  private rewireVideoDelay(): void {
    const video = this.videoElement;
    const source = video ? this.sources.get(video) : undefined;
    if (!this.chain || !source) return;
    if (this.delayMs > 0 && this.delayNode && !this.videoDelayed) {
      source.disconnect();
      source.connect(this.delayNode);
      this.videoDelayed = true;
    } else if (this.delayMs === 0 && this.videoDelayed) {
      source.disconnect();
      source.connect(this.chain.input);
      this.videoDelayed = false;
    }
  }

  routeIfEngaged(): void {
    if (this.engaged) void this.route();
  }

  dispose(): void {
    liveEngines.delete(this);
    this.setElements([]);
    this.chain?.output.disconnect();
    this.chain = null;
    this.delayNode?.disconnect();
    this.delayNode = null;
    this.videoDelayed = false;
    if (routedElements.size === 0) armVideoIdleSuspend();
  }

  private async route(): Promise<void> {
    if (unavailable || this.routing) return;
    const ctx = videoContext();
    if (!ctx) {
      setUnavailable(true);
      void logToBackend("warn", "video equalizer off: no AudioContext in this webview");
      return;
    }
    this.routing = true;
    try {
      if ((await checkRouting(ctx)) !== true || !this.engaged) return;
      if (!this.chain) {
        this.chain = new EqChain(ctx);
        this.chain.output.connect(ctx.destination);
        this.chain.apply(this.spec);
        this.chain.setBoost(this.boost);
      }
      if (this.delayMs > 0 && !this.delayNode) {
        this.delayNode = ctx.createDelay(AUDIO_DELAY_MAX_SECONDS);
        this.delayNode.delayTime.setTargetAtTime(this.delayMs / 1000, ctx.currentTime, RAMP_TIME_CONSTANT);
        this.delayNode.connect(this.chain.input);
      }
      for (const el of this.elements) this.connectOrSkip(ctx, this.chain, el);
    } catch (error) {
      setUnavailable(true);
      void logToBackend("warn", "video equalizer off: WebAudio failed", {
        error: errorText(error),
        state: ctx.state,
        sampleRate: ctx.sampleRate,
      });
    } finally {
      this.routing = false;
    }
  }

  /** One element WebAudio refuses (say, one already given a source) leaves the others routed. */
  private connectOrSkip(ctx: AudioContext, chain: EqChain, el: HTMLMediaElement): void {
    if (this.refused.has(el)) return;
    try {
      this.connect(ctx, chain, el);
    } catch (error) {
      this.refused.add(el);
      void logToBackend("warn", "video equalizer: could not route an element", {
        element: el.tagName.toLowerCase(),
        error: errorText(error),
      });
    }
  }

  private connect(ctx: AudioContext, chain: EqChain, el: HTMLMediaElement): void {
    if (this.sources.has(el) && routedElements.has(el)) return;
    // Without CORS from the start the samples reach WebAudio as silence.
    if (el.crossOrigin !== "anonymous") return;
    let source = this.sources.get(el);
    if (!source) {
      source = ctx.createMediaElementSource(el);
      this.sources.set(el, source);
      void logToBackend("info", "video equalizer routed", {
        element: el.tagName.toLowerCase(),
        baseLatencyMs: Math.round(ctx.baseLatency * 1_000),
        outputLatencyMs: Math.round((ctx.outputLatency ?? 0) * 1_000),
      });
    }
    // Only the video element's own sound goes through the delay node. The
    // separate audio element's delay is the clock offset, never this node.
    if (el === this.videoElement && this.delayMs > 0 && this.delayNode) {
      source.connect(this.delayNode);
      this.videoDelayed = true;
    } else {
      source.connect(chain.input);
    }
    routedElements.add(el);
    if (!el.paused) void resumeWithin(ctx);
  }
}

/** False once WebAudio failed, or kept proving silent, for video in this window. */
export const videoEqAvailable = (): boolean => !unavailable;

export function onVideoEqAvailabilityChange(listener: () => void): () => void {
  availabilityListeners.add(listener);
  return () => availabilityListeners.delete(listener);
}

/**
 * Clears an earlier failure and runs the self-test now. Called from a click, which also lets a
 * context the webview held back start. True when video audio comes out of WebAudio again.
 */
export async function retryVideoEq(): Promise<boolean> {
  if (IS_LINUX_RUNTIME) return false;
  silentResults = 0;
  routingWorks = null;
  const ctx = videoContext();
  if (!ctx) return false;
  const works = await checkRouting(ctx);
  if (works === false) setUnavailable(true);
  if (works !== true) return false;
  setUnavailable(false);
  for (const engine of liveEngines) engine.routeIfEngaged();
  return true;
}
