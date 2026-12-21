/**
 * Frontend side of the Designer Core-Engine™ attach: Tauri command client,
 * session state, and the `native` output-engine registration.
 *
 * The native engine is the Deviant Multimedia Engine™ (DME™) hands of
 * Designer Core-Engine™, linked into the Rust backend through the
 * designer-core-engine assembly pin. Which output backend it has is the
 * engine's own answer, reported in its capabilities (`output_backend`):
 * WASAPI on Windows, PipeWire on Linux (Flow's Linux builds enable the
 * hands' `pipewire-backend` feature), and no backend (`"none"`) in a
 * default-features build anywhere else — where it honestly reports
 * unavailable and every open fails without ever opening a shared stream.
 * A PipeWire stream is real native playback but never exclusive: the
 * session counts it as engaged (it is what is playing) while
 * `exclusiveMode` keeps reporting false for it. Nothing here claims bit-perfect: `capabilities()`
 * reports `bitPerfect: false` always, and `exclusiveMode` only while a
 * stream is actually open and exclusive. When an open or feed fails, the
 * state keeps the engine's reason so the badge can say so instead of
 * passing as Direct.
 */
import { invokeBackend } from "../api/errors";
import {
  EMPTY_AUTO_EQ_STATUS,
  EMPTY_EQ_VERIFICATION,
  type AutoEqConfig,
  type AutoEqStatus,
  type EqVerification,
  type MeasuredQuality,
  type NativeEqCurve,
  type NativeEqStatus,
} from "./nativeEq";
import type { AudioOutputEngine, OutputEngineCapabilities } from "./outputEngine";

export interface NativeAudioDevice {
  id: string;
  name: string;
}

export interface NativeAudioFormat {
  sample_rate: number;
  channels: number;
  container_bits: number;
  valid_bits: number;
  float: boolean;
}

export interface NativeAudioStreamStatus {
  active: boolean;
  exclusive: boolean;
  format: NativeAudioFormat | null;
  error: string | null;
  underrun_frames: number;
  queued_frames: number;
  pending_device_frames: number;
}

export interface NativeAudioCapabilities {
  hardware_output_available: boolean;
  /** The output backend the engine itself reports: "wasapi" | "pipewire" | "none". */
  output_backend: string;
  /** Attribution for the linked engine stack (Designer assembly + pinned half revisions). */
  engine: string;
  supported_decoders: string[];
  stream: NativeAudioStreamStatus;
}

/**
 * An open attempt. A failure is data: `active` false, `error` the engine's
 * reason. `exclusive` says only whether the opened stream holds the device
 * exclusively (WASAPI); a PipeWire stream opens `active: true,
 * exclusive: false`.
 */
export interface NativeAudioOpenResult {
  active: boolean;
  exclusive: boolean;
  format: NativeAudioFormat | null;
  error: string | null;
}

/** What the badge and the options UI read. */
export interface NativeAudioState {
  /** A native stream is open and carrying audio — the native path is what is playing. */
  engaged: boolean;
  /** Whether that stream holds the device exclusively (WASAPI only; always false on PipeWire). */
  exclusive: boolean;
  format: NativeAudioFormat | null;
  /** Why the last open or feed failed; kept until the next open succeeds. */
  error: string | null;
  /** Whether the linked engine reports a hardware output backend on this machine. */
  supported: boolean;
  /** The engine-reported output backend ("wasapi" | "pipewire" | "none"); null until probed. */
  outputBackend: string | null;
  /** Attribution for the linked engine stack; null until probed. */
  engine: string | null;
  /** Step E: the brain's verdict on the applied native EQ curve. */
  eqVerification: EqVerification;
  /** Step E: the brain's measured quality of the playing track (the seal's measured input). */
  measuredQuality: MeasuredQuality | null;
  /** Step E-Auto: where Auto EQ stands, which inputs it used, and the curve it generated. */
  autoEq: AutoEqStatus;
}

export const emptyNativeAudioState = (): NativeAudioState => ({
  engaged: false,
  exclusive: false,
  format: null,
  error: null,
  supported: false,
  outputBackend: null,
  engine: null,
  eqVerification: EMPTY_EQ_VERIFICATION,
  measuredQuality: null,
  autoEq: EMPTY_AUTO_EQ_STATUS,
});

export async function fetchNativeAudioStatus(): Promise<NativeAudioCapabilities> {
  return invokeBackend<NativeAudioCapabilities>("native_audio_status");
}

export async function listNativeAudioDevices(): Promise<NativeAudioDevice[]> {
  return invokeBackend<NativeAudioDevice[]>("native_audio_devices");
}

export async function openNativeAudio(
  deviceId: string | null,
  sampleRate: number,
  channels: number,
): Promise<NativeAudioOpenResult> {
  return invokeBackend<NativeAudioOpenResult>("native_audio_open", {
    deviceId,
    sampleRate,
    channels,
  });
}

export async function feedNativeAudio(
  pcm: Uint8Array,
  sampleRate: number,
  channels: number,
): Promise<NativeAudioStreamStatus> {
  return invokeBackend<NativeAudioStreamStatus>("native_audio_feed", {
    pcm,
    sampleRate,
    channels,
  });
}

export async function closeNativeAudio(): Promise<void> {
  return invokeBackend<void>("native_audio_close");
}

export async function setNativeEq(curve: NativeEqCurve | null): Promise<EqVerification> {
  return invokeBackend<EqVerification>("native_audio_set_eq", { curve });
}

export async function fetchNativeEqStatus(): Promise<NativeEqStatus> {
  return invokeBackend<NativeEqStatus>("native_audio_eq_status");
}

export async function setNativeAutoEqConfig(config: AutoEqConfig): Promise<AutoEqStatus> {
  return invokeBackend<AutoEqStatus>("native_audio_set_auto_eq_config", { config });
}

/** The sink `MusicAudioEngine` feeds: the native path behind a mockable seam. */
export interface NativeAudioSink {
  /** Whether the engine reports hardware output here (cached probe, false until probed). */
  isAvailable(): boolean;
  open(sampleRate: number, channels: number): Promise<NativeAudioOpenResult>;
  feed(pcm: Uint8Array, sampleRate: number, channels: number): Promise<NativeAudioStreamStatus>;
  close(): Promise<void>;
  /** Step E: apply (or clear, with null) the EQ curve on the engine's DSP stage. */
  setEq(curve: NativeEqCurve | null): Promise<EqVerification>;
  /** Step E: the current EQ verdict + measured track quality. */
  eqStatus(): Promise<NativeEqStatus>;
  /** Step E-Auto: store the Auto EQ config (setting + taste/device profile data). */
  setAutoEqConfig(config: AutoEqConfig): Promise<AutoEqStatus>;
}

class NativeAudioSession {
  private state: NativeAudioState = emptyNativeAudioState();
  private listeners = new Set<(state: NativeAudioState) => void>();
  private probePromise: Promise<boolean> | null = null;
  private deviceId: string | null = null;
  /** Last Step E status refresh (feed-throttled polling for the verdict). */
  private eqStatusAt = 0;

  getState(): NativeAudioState {
    return { ...this.state };
  }

  onStateChange(listener: (state: NativeAudioState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(patch: Partial<NativeAudioState>): void {
    this.state = { ...this.state, ...patch };
    const snapshot = this.getState();
    for (const listener of this.listeners) listener(snapshot);
  }

  /** Probes the backend once; true when the engine reports hardware output here. */
  probe(): Promise<boolean> {
    if (!this.probePromise) {
      this.probePromise = fetchNativeAudioStatus()
        .then((caps) => {
          this.setState({
            supported: caps.hardware_output_available,
            outputBackend: caps.output_backend,
            engine: caps.engine,
          });
          return caps.hardware_output_available;
        })
        .catch(() => {
          this.setState({ supported: false });
          return false;
        });
    }
    return this.probePromise;
  }

  isSupported(): boolean {
    return this.state.supported;
  }

  /** The device to open on (`null` = the system default endpoint). */
  setDeviceId(deviceId: string | null): void {
    this.deviceId = deviceId;
  }

  getDeviceId(): string | null {
    return this.deviceId;
  }

  async open(sampleRate: number, channels: number): Promise<NativeAudioOpenResult> {
    const result = await openNativeAudio(this.deviceId, sampleRate, channels);
    if (result.active && result.format) {
      // Opened and carrying audio: that is engagement, whether the stream
      // is exclusive (WASAPI) or not (PipeWire). Exclusivity is tracked
      // alongside, never as the success test.
      this.setState({ engaged: true, exclusive: result.exclusive, format: result.format, error: null });
      notifyNativeAudioEngaged();
    } else {
      this.setState({
        engaged: false,
        exclusive: false,
        format: null,
        error: result.error ?? "native open failed",
      });
    }
    return result;
  }

  async feed(pcm: Uint8Array, sampleRate: number, channels: number): Promise<NativeAudioStreamStatus> {
    const status = await feedNativeAudio(pcm, sampleRate, channels);
    if (!status.active) {
      this.setState({
        engaged: false,
        exclusive: false,
        error: status.error ?? "native stream ended",
      });
    } else if (status.exclusive !== this.state.exclusive) {
      this.setState({ exclusive: status.exclusive });
    }
    // The EQ verdict resolves only after post-change audio is measured;
    // poll the Step E status while the stream runs (throttled — feeds
    // arrive many times a second, the verdict moves at human pace).
    const now = Date.now();
    if (status.active && now - this.eqStatusAt >= 2000) {
      this.eqStatusAt = now;
      void this.refreshEqStatus();
    }
    return status;
  }

  /** Applies (or clears) the EQ curve on the engine's DSP stage and records the starting verdict. */
  async setEq(curve: NativeEqCurve | null): Promise<EqVerification> {
    const verification = await setNativeEq(curve);
    this.setState({ eqVerification: verification });
    return verification;
  }

  /** Reads the Step E snapshot (verdict + measured quality + Auto EQ) into the session state. */
  async eqStatus(): Promise<NativeEqStatus> {
    const status = await fetchNativeEqStatus();
    this.setState({
      eqVerification: status.eqVerification,
      measuredQuality: status.measuredQuality,
      autoEq: status.autoEq,
    });
    return status;
  }

  /** Stores the Step E-Auto config and records the standing it returns. */
  async setAutoEqConfig(config: AutoEqConfig): Promise<AutoEqStatus> {
    const status = await setNativeAutoEqConfig(config);
    this.setState({ autoEq: status });
    return status;
  }

  private async refreshEqStatus(): Promise<void> {
    try {
      await this.eqStatus();
    } catch {
      // A failed status read leaves the last verdict standing.
    }
  }

  /** Releases the stream. A failure reason from the last open or feed stays until the next open succeeds. */
  async close(): Promise<void> {
    try {
      await closeNativeAudio();
    } catch {
      // Closing a dead stream is fine.
    }
    this.setState({ engaged: false, exclusive: false, format: null });
  }
}

export const nativeAudio = new NativeAudioSession();

/**
 * Step E-Auto seam: notified whenever a native stream opens. The Auto
 * EQ module registers here (from `autoEq.ts`, loaded by the settings
 * wiring) to refresh its device profile now the output is known —
 * kept as a registration so this client layer never imports the
 * config builder, and test doubles of the sink never trigger it.
 */
const engagedListeners = new Set<() => void>();
export function onNativeAudioEngaged(listener: () => void): () => void {
  engagedListeners.add(listener);
  return () => engagedListeners.delete(listener);
}
function notifyNativeAudioEngaged(): void {
  for (const listener of engagedListeners) listener();
}

/** Starts the one-time backend probe; call at startup so the answer is cached by first play. */
export function probeNativeAudio(): Promise<boolean> {
  return nativeAudio.probe();
}

export const nativeAudioSink: NativeAudioSink = {
  isAvailable: () => nativeAudio.isSupported(),
  open: (sampleRate, channels) => nativeAudio.open(sampleRate, channels),
  feed: (pcm, sampleRate, channels) => nativeAudio.feed(pcm, sampleRate, channels),
  close: () => nativeAudio.close(),
  setEq: (curve) => nativeAudio.setEq(curve),
  eqStatus: () => nativeAudio.eqStatus(),
  setAutoEqConfig: (config) => nativeAudio.setAutoEqConfig(config),
};

/**
 * The `native` output engine. Registered in `outputEngines` — that is the
 * attach point. `isAvailable` answers the registry's question, "what is
 * playing sound right now": true while a native stream is open and
 * carrying audio, exclusive (WASAPI) or not (PipeWire) — exclusivity is a
 * separate capability, reported in `capabilities()`, never the activity
 * test. The "can this machine do it at all" question is the probe
 * (`nativeAudio.isSupported()`), not this.
 */
export const nativeAudioOutputEngine: AudioOutputEngine = {
  id: "native",
  label: "Designer Core-Engine™",
  isAvailable: () => nativeAudio.getState().engaged,
  capabilities: (): OutputEngineCapabilities => {
    const state = nativeAudio.getState();
    return {
      exclusiveMode: state.engaged && state.exclusive,
      // Never claimed: the sources are lossy YouTube audio, and the badge
      // says so. Exclusive only means nothing else touches the stream.
      bitPerfect: false,
      path:
        state.engaged && state.format
          ? state.exclusive
            ? `Exclusive device · ${state.format.sample_rate} Hz · ${state.format.valid_bits}-bit`
            : `Native device · ${state.format.sample_rate} Hz · ${state.format.valid_bits}-bit`
          : state.error
            ? `Native output unavailable — ${state.error}`
            : state.outputBackend === "none"
              ? "Native engine idle — no output backend in this build"
              : "Native engine idle",
    };
  },
};
