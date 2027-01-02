import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/**
 * Voice dictation (Phase 1: ears + dictation). Everything is recognized on
 * this device by the Rust voice service — no audio ever leaves it. These
 * wrappers fail soft: on a build or platform without the engine,
 * `voiceAvailable` answers false and the mic button simply never renders
 * (no dead button, ever).
 */

export type VoiceModelId = "tiny.en-q5_1" | "base.en-q5_1";

export interface VoiceModelInfo {
  id: VoiceModelId;
  /** The model's download size, for the honest first-run prompt. */
  sizeLabel: string;
}

export const VOICE_MODELS: VoiceModelInfo[] = [
  { id: "tiny.en-q5_1", sizeLabel: "32 MB" },
  { id: "base.en-q5_1", sizeLabel: "57 MB" },
];

export function voiceModelInfo(id: string): VoiceModelInfo {
  const fallback = VOICE_MODELS[0] as VoiceModelInfo;
  return VOICE_MODELS.find((model) => model.id === id) ?? fallback;
}

export type VoiceModelState = "absent" | "downloading" | "ready";

export interface VoiceModelStatus {
  state: VoiceModelState;
  received: number;
  total: number;
}

export type VoiceDownloadPhase =
  | "downloading"
  | "verifying"
  | "ready"
  | "failed"
  | "canceled";

export interface VoiceModelProgress {
  model: string;
  state: VoiceDownloadPhase;
  received: number;
  total: number;
  error: string | null;
}

export interface VoiceTranscript {
  text: string;
}

/** The readable message out of whatever an invoke rejected with. */
export function voiceErrorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  return "Unknown error";
}

export async function voiceAvailable(): Promise<boolean> {
  try {
    return await invoke<boolean>("voice_available");
  } catch {
    return false;
  }
}

export function voiceModelStatus(model: string): Promise<VoiceModelStatus> {
  return invoke<VoiceModelStatus>("voice_model_status", { model });
}

export function voiceModelDownload(model: string): Promise<void> {
  return invoke<void>("voice_model_download", { model });
}

export function voiceModelDownloadCancel(): Promise<void> {
  return invoke<void>("voice_model_download_cancel");
}

export function voiceBegin(model: string): Promise<void> {
  return invoke<void>("voice_begin", { model });
}

export function voiceFinish(model: string): Promise<VoiceTranscript> {
  return invoke<VoiceTranscript>("voice_finish", { model });
}

export function voiceCancel(): Promise<void> {
  return invoke<void>("voice_cancel");
}

export function onVoiceLevel(callback: (level: number) => void): Promise<UnlistenFn> {
  return listen<number>("voice://level", (event) => callback(event.payload));
}

export function onVoiceModelProgress(
  callback: (progress: VoiceModelProgress) => void,
): Promise<UnlistenFn> {
  return listen<VoiceModelProgress>("voice://model-progress", (event) =>
    callback(event.payload),
  );
}
