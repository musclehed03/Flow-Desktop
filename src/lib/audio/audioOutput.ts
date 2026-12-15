import { useEffect, useState } from "react";
import { invokeBackend } from "../api/errors";

export type AudioOutputSource = "stream" | "default_sink" | "unknown";

export type AudioOutputKind =
  | "headphones"
  | "bluetooth"
  | "hdmi"
  | "speaker"
  | "virtual"
  | "unknown";

export interface AudioOutputInfo {
  source: AudioOutputSource;
  label: string | null;
  sinkName: string | null;
  port: string | null;
  kind: AudioOutputKind;
  backend: string | null;
  reason: string | null;
}

export interface AudioOutputCopy {
  displayLabel: string;
  sourceTag: "Live" | "Default" | "Unknown";
  tooltipTitle: string;
  tooltipDetail: string;
  ariaLabel: string;
  borderStyle: "solid" | "dashed" | "dotted";
}

export const UNKNOWN_AUDIO_OUTPUT: AudioOutputInfo = {
  source: "unknown",
  label: null,
  sinkName: null,
  port: null,
  kind: "unknown",
  backend: null,
  reason: null,
};

const VALID_SOURCES = new Set<AudioOutputSource>(["stream", "default_sink", "unknown"]);
const VALID_KINDS = new Set<AudioOutputKind>([
  "headphones",
  "bluetooth",
  "hdmi",
  "speaker",
  "virtual",
  "unknown",
]);

const KIND_LABELS: Record<AudioOutputKind, string> = {
  headphones: "Headphones",
  bluetooth: "Bluetooth",
  hdmi: "HDMI / DisplayPort",
  speaker: "Speakers",
  virtual: "Virtual sink",
  unknown: "Unknown device",
};

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Validates and normalizes the backend payload without ever fabricating a device name. */
export function normalizeAudioOutputInfo(raw: unknown): AudioOutputInfo {
  if (!raw || typeof raw !== "object") {
    return { ...UNKNOWN_AUDIO_OUTPUT, reason: "Audio output unavailable" };
  }
  const obj = raw as Record<string, unknown>;
  const source: AudioOutputSource =
    typeof obj.source === "string" && VALID_SOURCES.has(obj.source as AudioOutputSource)
      ? (obj.source as AudioOutputSource)
      : "unknown";
  const label = cleanText(obj.label);
  const sinkName = cleanText(obj.sinkName);
  const port = cleanText(obj.port);
  const kind: AudioOutputKind =
    typeof obj.kind === "string" && VALID_KINDS.has(obj.kind as AudioOutputKind)
      ? (obj.kind as AudioOutputKind)
      : "unknown";
  const backend = cleanText(obj.backend);
  const reason = cleanText(obj.reason);

  if (source !== "unknown" && !label && !sinkName) {
    return {
      source: "unknown",
      label: null,
      sinkName: null,
      port: null,
      kind: "unknown",
      backend,
      reason: reason ?? "Output sink name missing",
    };
  }

  return {
    source,
    label: label ?? sinkName,
    sinkName,
    port,
    kind: source === "unknown" ? "unknown" : kind,
    backend,
    reason: source === "unknown" ? (reason ?? "Output sink unknown") : null,
  };
}

/** Builds grayscale-safe, honest copy and non-color border/tag cues for the output display. */
export function buildAudioOutputCopy(info: AudioOutputInfo): AudioOutputCopy {
  if (info.source === "unknown" || !info.label) {
    const detail = info.reason
      ? `Output unknown · ${info.reason}`
      : "Output sink could not be detected";
    return {
      displayLabel: "Unknown output",
      sourceTag: "Unknown",
      tooltipTitle: "Audio output: Unknown",
      tooltipDetail: detail,
      ariaLabel: `Audio output: Unknown. ${detail}`,
      borderStyle: "dotted",
    };
  }

  const isLive = info.source === "stream";
  const sourceTag = isLive ? "Live" : "Default";
  const provenance = isLive ? "Active app stream" : "System default (no active stream)";
  const labelLower = info.label.toLowerCase();
  const portPart =
    info.port && !labelLower.includes(info.port.toLowerCase()) ? info.port : null;
  const kindLabel = KIND_LABELS[info.kind];
  const kindPart =
    info.kind !== "unknown" &&
    (!portPart || !portPart.toLowerCase().includes(kindLabel.toLowerCase())) &&
    !labelLower.includes(kindLabel.toLowerCase())
      ? kindLabel
      : null;

  const tooltipDetail = [provenance, portPart, kindPart, info.backend]
    .filter(Boolean)
    .join(" · ");
  const tooltipTitle = `Audio output: ${info.label}`;

  return {
    displayLabel: info.label,
    sourceTag,
    tooltipTitle,
    tooltipDetail,
    ariaLabel: `${tooltipTitle}. ${tooltipDetail}`,
    borderStyle: isLive ? "solid" : "dashed",
  };
}

export async function fetchAudioOutputSink(): Promise<AudioOutputInfo> {
  try {
    const raw = await invokeBackend<AudioOutputInfo>("get_audio_output_sink");
    return normalizeAudioOutputInfo(raw);
  } catch {
    return {
      ...UNKNOWN_AUDIO_OUTPUT,
      reason: "Audio server unavailable",
    };
  }
}

const POLL_INTERVAL_MS = 5000;

let latestInfo: AudioOutputInfo = UNKNOWN_AUDIO_OUTPUT;
let inFlight: Promise<AudioOutputInfo> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let listenersBound = false;
const subscribers = new Set<(info: AudioOutputInfo) => void>();

function notifyAll(next: AudioOutputInfo) {
  const unchanged =
    latestInfo.source === next.source &&
    latestInfo.label === next.label &&
    latestInfo.sinkName === next.sinkName &&
    latestInfo.port === next.port &&
    latestInfo.kind === next.kind &&
    latestInfo.backend === next.backend &&
    latestInfo.reason === next.reason;
  if (unchanged) return;
  latestInfo = next;
  for (const subscriber of subscribers) {
    subscriber(next);
  }
}

export function refreshAudioOutputSink(): Promise<AudioOutputInfo> {
  if (inFlight) return inFlight;
  inFlight = fetchAudioOutputSink()
    .then((next) => {
      notifyAll(next);
      return next;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

const handleFocusOrVisibility = () => {
  if (typeof document !== "undefined" && document.hidden) return;
  void refreshAudioOutputSink();
};

function startSharedPolling() {
  if (!pollTimer) {
    pollTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void refreshAudioOutputSink();
    }, POLL_INTERVAL_MS);
  }
  if (!listenersBound && typeof window !== "undefined") {
    listenersBound = true;
    window.addEventListener("focus", handleFocusOrVisibility);
    document.addEventListener("visibilitychange", handleFocusOrVisibility);
  }
}

function stopSharedPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (listenersBound && typeof window !== "undefined") {
    listenersBound = false;
    window.removeEventListener("focus", handleFocusOrVisibility);
    document.removeEventListener("visibilitychange", handleFocusOrVisibility);
  }
}

/**
 * Subscribes to the shared real audio output sink poller.
 * Pass an optional `refreshTrigger` (e.g. playback state) to refresh promptly when streams start/stop.
 */
export function useAudioOutputSink(refreshTrigger?: unknown, enabled = true): AudioOutputInfo {
  const [info, setInfo] = useState<AudioOutputInfo>(latestInfo);

  useEffect(() => {
    if (!enabled) return undefined;
    subscribers.add(setInfo);
    startSharedPolling();
    void refreshAudioOutputSink();

    return () => {
      subscribers.delete(setInfo);
      if (subscribers.size === 0) {
        stopSharedPolling();
      }
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || refreshTrigger === undefined) return;
    void refreshAudioOutputSink();
  }, [enabled, refreshTrigger]);

  return info;
}

export function resetAudioOutputClientForTests() {
  stopSharedPolling();
  subscribers.clear();
  latestInfo = UNKNOWN_AUDIO_OUTPUT;
  inFlight = null;
}
