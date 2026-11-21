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
// WebAudio failed or delivered silence in this window: video plays from its elements alone.
// WebKitGTK starts there. It taps a routed element with a sink that does not follow the clock
// (AudioSourceProviderGStreamer: `"sync", FALSE`), about a second ahead of the sound. Measured on
// 2.52.6: the element's clock reads that second ahead, so the separate audio is kept out of step
// with the picture; the second plays on after a pause; and a routed element is never released, so
// each one a player drops leaves its decoder, threads and open files behind until the web process
// runs out of them.
let unavailable = IS_LINUX_RUNTIME;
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

function videoContext(): AudioContext | null {
  if (!sharedContext) {
    sharedContext = createAudioContext();
    if (sharedContext) keepRunning(sharedContext, () => [...routedElements].some((el) => !el.paused));
  }
  return sharedContext;
}

/** Runs the routing self-test once per window; a test that could not run is tried again later. */
function checkRouting(ctx: AudioContext): Promise<boolean | null> {
  routingWorks ??= probeMediaElementRouting(ctx).then((works) => {
    if (works === null) routingWorks = null;
    if (works === false) {
      unavailable = true;
      void logToBackend("warn", "video equalizer off: WebAudio returned silence from a media element");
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
    if (this.engaged) void this.route();
  }

  setEq(spec: EqGraphSpec, engaged: boolean): void {
    this.spec = spec;
    this.eqEngaged = engaged;
    if (this.engaged) void this.route();
    this.chain?.apply(spec);
  }

  setBoost(gain: number): void {
    this.boost = gain;
    if (this.engaged) void this.route();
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

  dispose(): void {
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
      unavailable = true;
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
      for (const el of this.elements) this.connect(ctx, this.chain, el);
    } catch (error) {
      unavailable = true;
      console.warn("[mediaEqEngine] WebAudio unavailable, video plays without the equalizer", error);
    } finally {
      this.routing = false;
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

/** False once WebAudio failed or proved silent for video in this window. */
export const videoEqAvailable = (): boolean => !unavailable;
