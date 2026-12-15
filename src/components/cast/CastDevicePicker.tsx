import { useEffect } from "react";
import { AlertCircle, Cast, Loader2, RefreshCw, Speaker, Tv } from "lucide-react";

import type { CastStage } from "../../lib/cast/api";
import type { CastMediaKind } from "../../lib/cast/metadata";
import { useCastStore } from "../../store/useCastStore";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

const STAGE_LABELS: Record<CastStage, string> = {
  discovery: "Discovery error",
  connect: "Connection error",
  load: "Load error",
};

interface CastDevicePickerProps {
  onClose: () => void;
  preferredKind?: CastMediaKind;
}

export function CastDevicePicker({ onClose, preferredKind }: CastDevicePickerProps) {
  const devices = useCastStore((s) => s.devices);
  const isDiscovering = useCastStore((s) => s.isDiscovering);
  const connectionState = useCastStore((s) => s.connectionState);
  const activeDevice = useCastStore((s) => s.activeDevice);
  const error = useCastStore((s) => s.error);
  const discover = useCastStore((s) => s.discover);
  const startCast = useCastStore((s) => s.startCast);
  const stopCast = useCastStore((s) => s.stopCast);

  useEffect(() => {
    void discover();
  }, [discover]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSelect = async (deviceId: string) => {
    const device = devices.find((d) => d.id === deviceId);
    if (!device) return;
    await startCast(device, preferredKind);
    if (useCastStore.getState().connectionState === "connected") {
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Cast to Chromecast device"
      className="w-80 rounded-2xl border border-outline-soft bg-surface-container-high p-3 text-chrome-neutral-100 shadow-2xl"
    >
      <div className="flex items-center justify-between gap-2 border-b border-outline-soft pb-2">
        <div className="flex items-center gap-2">
          <Cast className="h-4 w-4 shrink-0" aria-hidden />
          <span className="text-sm font-semibold">Cast to device</span>
        </div>
        <button
          type="button"
          onClick={() => void discover()}
          disabled={isDiscovering}
          aria-label="Refresh Chromecast devices"
          className={`grid h-7 w-7 place-items-center rounded-lg border border-outline-soft text-chrome-neutral-200 hover:bg-surface-container-highest disabled:opacity-50 ${FOCUS}`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isDiscovering ? "animate-spin" : ""}`} aria-hidden />
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-2.5 flex items-start gap-2 rounded-xl border-2 border-chrome-neutral-200 bg-surface-container-highest p-2.5 text-xs"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <div className="min-w-0">
            <p className="font-bold uppercase tracking-wide">{STAGE_LABELS[error.stage]}</p>
            <p className="mt-0.5 text-chrome-neutral-200">{error.message}</p>
          </div>
        </div>
      )}

      <div aria-live="polite" className="mt-2.5 space-y-1.5">
        {isDiscovering && devices.length === 0 && (
          <div className="flex items-center gap-2 rounded-xl border border-outline-soft px-3 py-4 text-xs text-chrome-neutral-300">
            <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden />
            <span>Scanning local network for Chromecast devices…</span>
          </div>
        )}

        {!isDiscovering && devices.length === 0 && !error && (
          <p className="rounded-xl border border-outline-soft px-3 py-4 text-xs text-chrome-neutral-300">
            No Chromecast devices found on this LAN. Check that your Chromecast is powered on and on the same network.
          </p>
        )}

        {devices.map((device) => {
          const isActive = activeDevice?.id === device.id && connectionState === "connected";
          const isConnecting = activeDevice?.id === device.id && connectionState === "connecting";
          const capabilityLabel = device.supportsVideo ? "Audio & Video" : "Audio only";

          return (
            <button
              key={device.id}
              type="button"
              onClick={() => void handleSelect(device.id)}
              disabled={isConnecting}
              aria-pressed={isActive}
              aria-label={`Cast to ${device.name}, ${capabilityLabel}`}
              className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-start transition-colors hover:bg-surface-container-highest ${
                isActive
                  ? "border-2 border-chrome-neutral-100 bg-surface-container-highest"
                  : "border-outline-soft bg-surface-container"
              } ${FOCUS}`}
            >
              {device.supportsVideo ? (
                <Tv className="h-4 w-4 shrink-0" aria-hidden />
              ) : (
                <Speaker className="h-4 w-4 shrink-0" aria-hidden />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{device.name}</span>
                <span className="block truncate text-xs text-chrome-neutral-400">
                  {device.model} · {capabilityLabel}
                </span>
              </span>
              {isConnecting ? (
                <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden />
              ) : isActive ? (
                <span className="rounded-full border border-chrome-neutral-100 px-2 py-0.5 text-[11px] font-bold">
                  Active
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {connectionState === "connected" && activeDevice && (
        <div className="mt-3 border-t border-outline-soft pt-2.5">
          <button
            type="button"
            onClick={() => {
              void stopCast();
              onClose();
            }}
            aria-label={`Stop casting to ${activeDevice.name} and play locally`}
            className={`w-full rounded-xl border border-chrome-neutral-200 px-3 py-2 text-xs font-semibold hover:bg-surface-container-highest ${FOCUS}`}
          >
            Stop casting ({activeDevice.name})
          </button>
        </div>
      )}
    </div>
  );
}
