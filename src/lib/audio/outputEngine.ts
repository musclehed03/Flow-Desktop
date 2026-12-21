/**
 * Output-engine seam for Designer Core-Engine™.
 *
 * The native engine is the Deviant Multimedia Engine™ (DME™) hands of
 * Designer Core-Engine™. It lives in its own repos — the assembly at
 * https://github.com/musclehed03/Designer-Core-Engine — and is consumed
 * as a pinned Cargo dependency of the Rust backend, which reports the
 * engine's own capabilities up through `nativeAudio.ts`. See
 * docs/deviant-audio-engine.md.
 *
 * This file is the registry: every output path in the app goes through
 * it. The native engine registered itself as `native` on attach
 * (2026-11-14) and was re-pinned to the Designer Core-Engine™ assembly
 * on 2026-12-21; nothing else needed to change at the seam.
 *
 * Honesty rule: `bitPerfect` is never claimed here. The web path plays
 * through the browser decoder and the OS mixer, from lossy sources, so it
 * reports exactly that. The native engine reports its own capabilities
 * when it registers — and only what it can prove.
 */
import { webAudioSupported } from './audioContext';
import { nativeAudioOutputEngine } from './nativeAudio';

export type OutputEngineId = 'web' | 'native';

export interface OutputEngineCapabilities {
  /** Takes the output device exclusively; nothing else touches the stream. */
  exclusiveMode: boolean;
  /** True only when the engine can prove bit-perfect delivery for the track. */
  bitPerfect: boolean;
  /** The path the samples take, in plain language for the badge. */
  path: string;
}

export interface AudioOutputEngine {
  id: OutputEngineId;
  /** User-facing name, e.g. "Web audio" / "Designer Core-Engine™". */
  label: string;
  isAvailable(): boolean;
  capabilities(): OutputEngineCapabilities;
}

export const webAudioOutputEngine: AudioOutputEngine = {
  id: 'web',
  label: 'Web audio',
  isAvailable: () => webAudioSupported(),
  capabilities: () => ({
    exclusiveMode: false,
    bitPerfect: false,
    path: 'Browser decode, OS mixer in the path, lossy sources stay lossy.',
  }),
};

/**
 * Registered output engines. `native` is Designer Core-Engine™, attached
 * 2026-11-14: it is present in the registry from the start, but it only ever
 * *plays* while a native stream is open — `activeOutputEngine` below checks
 * `isAvailable()` rather than mere registration.
 */
export const outputEngines: Record<OutputEngineId, AudioOutputEngine | null> = {
  web: webAudioOutputEngine,
  native: nativeAudioOutputEngine,
};

/** The engine actually playing sound right now. `native` while its stream is open and carrying audio — exclusive (WASAPI) or not (PipeWire); `exclusiveMode` is reported separately in its capabilities. Otherwise `web`. */
export function activeOutputEngine(): AudioOutputEngine {
  const native = outputEngines.native;
  return native && native.isAvailable() ? native : webAudioOutputEngine;
}
