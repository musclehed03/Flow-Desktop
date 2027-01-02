import { create } from "zustand";
import {
  onVoiceLevel,
  onVoiceModelProgress,
  voiceAvailable,
  voiceModelStatus,
  type VoiceModelProgress,
  type VoiceModelStatus,
} from "../lib/voice";
import { getString } from "../lib/i18n/index";
import { useUiStore } from "./useUiStore";

export type VoicePhase = "idle" | "listening" | "working";

interface VoiceState {
  /** Null until the first availability check answers. */
  available: boolean | null;
  phase: VoicePhase;
  /** The live listening meter, 0..=1 — a level and a label, never color alone. */
  level: number;
  statusByModel: Record<string, VoiceModelStatus>;
  progressByModel: Record<string, VoiceModelProgress>;
  setAvailable: (available: boolean) => void;
  setPhase: (phase: VoicePhase) => void;
  setLevel: (level: number) => void;
  setModelStatus: (model: string, status: VoiceModelStatus) => void;
  applyProgress: (progress: VoiceModelProgress) => void;
}

export const useVoiceStore = create<VoiceState>((set) => ({
  available: null,
  phase: "idle",
  level: 0,
  statusByModel: {},
  progressByModel: {},
  setAvailable: (available) => set({ available }),
  setPhase: (phase) => set({ phase, ...(phase === "idle" ? { level: 0 } : {}) }),
  setLevel: (level) => set({ level }),
  setModelStatus: (model, status) =>
    set((state) => ({ statusByModel: { ...state.statusByModel, [model]: status } })),
  applyProgress: (progress) =>
    set((state) => ({
      progressByModel: { ...state.progressByModel, [progress.model]: progress },
    })),
}));

/** Checks whether this build can listen at all; hides the button if not. */
export async function refreshVoiceAvailability(): Promise<void> {
  useVoiceStore.getState().setAvailable(await voiceAvailable());
}

/** Refreshes one model's on-device status; failures leave the last known. */
export async function refreshVoiceModelStatus(model: string): Promise<void> {
  try {
    useVoiceStore.getState().setModelStatus(model, await voiceModelStatus(model));
  } catch {
    // The status command failing is not worth a toast; the button's press
    // path re-checks and reports honestly there.
  }
}

let subscriptionsStarted = false;

/**
 * Wires the backend's level and model-progress events into the store, once.
 * A finished download refreshes that model's status; a failed one says so
 * out loud — a download the user asked for never dies in silence.
 */
export function ensureVoiceSubscriptions(): void {
  if (subscriptionsStarted) return;
  subscriptionsStarted = true;
  void onVoiceLevel((level) => {
    useVoiceStore.getState().setLevel(level);
  }).catch(() => {
    subscriptionsStarted = false;
  });
  void onVoiceModelProgress((progress) => {
    useVoiceStore.getState().applyProgress(progress);
    if (progress.state === "ready") {
      void refreshVoiceModelStatus(progress.model);
    }
    if (progress.state === "failed") {
      useUiStore.getState().showToast({
        message: getString("voice_download_failed"),
        variant: "error",
        durationMs: 8000,
      });
      void refreshVoiceModelStatus(progress.model);
    }
    if (progress.state === "canceled") {
      void refreshVoiceModelStatus(progress.model);
    }
  }).catch(() => {
    subscriptionsStarted = false;
  });
}
