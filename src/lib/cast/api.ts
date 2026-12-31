import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type { CastMediaKind, CastMediaMetadata, CastQueuePreviewItem } from "./metadata";

export type CastStage = "discovery" | "connect" | "load";

export interface CastError {
  stage: CastStage;
  message: string;
}

export interface CastDevice {
  id: string;
  name: string;
  model: string;
  host: string;
  port: number;
  supportsVideo: boolean;
  supportsAudio: boolean;
}

export interface CastSessionSnapshot {
  connected: boolean;
  device: CastDevice | null;
  appId: string | null;
  sessionId: string | null;
  transportId: string | null;
  mediaSessionId: number | null;
  playerState: string;
  idleReason: string | null;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
}

export interface CastCustomState {
  shuffle: boolean;
  repeatMode: string;
  mediaKind: CastMediaKind;
  queueIndex: number;
  queueTotal: number;
  queuePreview: CastQueuePreviewItem[];
}

export interface CastLoadRequest {
  contentUrl: string;
  contentType: string;
  codec?: string | null;
  sourceKind?: string | null;
  remuxVideoUrl?: string | null;
  remuxAudioUrl?: string | null;
  remuxCacheKey?: string | null;
  metadata: CastMediaMetadata;
  startTimeSeconds: number;
  autoplay: boolean;
  customState: CastCustomState | null;
}

export interface CastStopResult {
  lastPositionSeconds: number;
  wasPlaying: boolean;
}

export function normalizeCastError(error: unknown, fallbackStage: CastStage): CastError {
  if (typeof error === "object" && error !== null) {
    const candidate = error as Partial<CastError>;
    if (
      (candidate.stage === "discovery" || candidate.stage === "connect" || candidate.stage === "load") &&
      typeof candidate.message === "string" &&
      candidate.message.trim().length > 0
    ) {
      return { stage: candidate.stage, message: candidate.message };
    }
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return { stage: fallbackStage, message: error.message };
  }
  return {
    stage: fallbackStage,
    message: typeof error === "string" && error.trim().length > 0 ? error : "Cast operation failed",
  };
}

export const castApi = {
  discover(timeoutMs = 4000): Promise<CastDevice[]> {
    return invoke<CastDevice[]>("cast_discover", { timeoutMs });
  },
  connect(device: CastDevice): Promise<CastSessionSnapshot> {
    return invoke<CastSessionSnapshot>("cast_connect", { device });
  },
  load(request: CastLoadRequest): Promise<CastSessionSnapshot> {
    return invoke<CastSessionSnapshot>("cast_load", { request });
  },
  play(): Promise<void> {
    return invoke<void>("cast_play");
  },
  pause(): Promise<void> {
    return invoke<void>("cast_pause");
  },
  seek(positionSeconds: number): Promise<void> {
    return invoke<void>("cast_seek", { positionSeconds });
  },
  setVolume(level: number, muted: boolean): Promise<void> {
    return invoke<void>("cast_set_volume", { level, muted });
  },
  syncState(state: CastCustomState): Promise<void> {
    return invoke<void>("cast_sync_state", { state });
  },
  stop(): Promise<CastStopResult> {
    return invoke<CastStopResult>("cast_stop");
  },
  status(): Promise<CastSessionSnapshot> {
    return invoke<CastSessionSnapshot>("cast_status");
  },
  onStatus(handler: (snapshot: CastSessionSnapshot) => void): Promise<UnlistenFn> {
    return listen<CastSessionSnapshot>("cast-status", (event) => handler(event.payload));
  },
};
