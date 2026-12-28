import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Cast,
  ListMusic,
  Loader2,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  Tv,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

import { castApi } from "../../lib/cast/api";
import { useReserveBottomSpace } from "../../lib/bottomChrome";
import { useProxiedImageUrl } from "../../lib/useProxiedImageUrl";
import { useCastStore } from "../../store/useCastStore";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

export function CastBar() {
  const connectionState = useCastStore((s) => s.connectionState);
  const activeDevice = useCastStore((s) => s.activeDevice);
  const mediaKind = useCastStore((s) => s.mediaKind);
  const queue = useCastStore((s) => s.queue);
  const currentIndex = useCastStore((s) => s.currentIndex);
  const playerState = useCastStore((s) => s.playerState);
  const currentTime = useCastStore((s) => s.currentTime);
  const duration = useCastStore((s) => s.duration);
  const volume = useCastStore((s) => s.volume);
  const muted = useCastStore((s) => s.muted);
  const isShuffle = useCastStore((s) => s.isShuffle);
  const repeatMode = useCastStore((s) => s.repeatMode);
  const error = useCastStore((s) => s.error);

  const {
    applySnapshot,
    togglePlay,
    next,
    previous,
    jumpToQueueIndex,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    stopCast,
    clearError,
  } = useCastStore.getState();

  const [queueOpen, setQueueOpen] = useState(false);
  const [artFailed, setArtFailed] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);

  const visible = connectionState === "connected" || connectionState === "connecting";
  useReserveBottomSpace(barRef, visible);

  const currentItem = queue[currentIndex] ?? null;
  const proxiedArt = useProxiedImageUrl(currentItem?.artworkUrl ?? null);

  useEffect(() => {
    setArtFailed(false);
  }, [currentItem?.id, proxiedArt]);

  // Listen for push status updates from the Rust CastV2 reader loop.
  useEffect(() => {
    if (!visible) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    void castApi
      .onStatus((snapshot) => {
        if (active) applySnapshot(snapshot);
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    const poll = window.setInterval(() => {
      if (useCastStore.getState().connectionState === "connected") {
        void castApi
          .status()
          .then((snap) => {
            if (active) applySnapshot(snap);
          })
          .catch(() => {});
      }
    }, 2000);

    return () => {
      active = false;
      window.clearInterval(poll);
      unlisten?.();
    };
  }, [visible, applySnapshot]);

  useEffect(() => {
    if (!queueOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setQueueOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [queueOpen]);

  if (!visible || !activeDevice) return null;

  const isPlaying = playerState === "PLAYING";
  const isBusy = connectionState === "connecting" || playerState === "BUFFERING";
  const repeatLabel =
    repeatMode === "one" ? "Repeat One" : repeatMode === "all" ? "Repeat All" : "Repeat Off";
  const effectiveDuration = duration > 0 ? duration : (currentItem?.durationSeconds ?? 0);
  const clampedTime = Math.min(currentTime, effectiveDuration || currentTime);

  return (
    <div
      ref={barRef}
      role="region"
      aria-label={`Casting to ${activeDevice.name}`}
      className="fixed bottom-4 left-1/2 z-[60] w-[94%] max-w-5xl -translate-x-1/2"
    >
      {queueOpen && (
        <div
          role="region"
          aria-label="Cast queue"
          className="mb-2 max-h-72 overflow-y-auto rounded-2xl border border-outline-soft bg-surface-container-high p-3 text-chrome-neutral-100 shadow-2xl"
        >
          <div className="mb-2 flex items-center justify-between border-b border-outline-soft pb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-chrome-neutral-300">
              Cast Queue ({queue.length})
            </span>
            <button
              type="button"
              onClick={() => setQueueOpen(false)}
              aria-label="Close cast queue"
              className={`grid h-7 w-7 place-items-center rounded-lg border border-outline-soft hover:bg-surface-container-highest ${FOCUS}`}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
          <ol className="space-y-1">
            {queue.map((item, idx) => {
              const isCurrent = idx === currentIndex;
              return (
                <li key={`${item.id}-${idx}`}>
                  <button
                    type="button"
                    onClick={() => void jumpToQueueIndex(idx)}
                    aria-current={isCurrent ? "true" : undefined}
                    aria-label={`Play ${item.title} by ${item.artist} on ${activeDevice.name}`}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-start text-xs transition-colors hover:bg-surface-container-highest ${
                      isCurrent
                        ? "border-2 border-chrome-neutral-100 bg-surface-container-highest font-semibold"
                        : "border-transparent"
                    } ${FOCUS}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-chrome-neutral-100">{item.title}</span>
                      <span className="block truncate text-chrome-neutral-400">{item.artist}</span>
                    </span>
                    {isCurrent && (
                      <span className="shrink-0 rounded-full border border-chrome-neutral-100 px-2 py-0.5 text-[10px] font-bold uppercase">
                        Playing
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-2 flex items-center justify-between gap-3 rounded-xl border-2 border-chrome-neutral-100 bg-surface-container-highest px-3 py-2 text-xs text-chrome-neutral-100 shadow-lg"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            <span>
              <strong className="uppercase">{error.stage}:</strong> {error.message}
            </span>
          </span>
          <button
            type="button"
            onClick={clearError}
            aria-label="Dismiss cast error"
            className={`grid h-6 w-6 place-items-center rounded border border-outline-soft ${FOCUS}`}
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}

      <div className="rounded-2xl border-2 border-outline-soft bg-surface-container-high px-4 py-3 text-chrome-neutral-100 shadow-2xl">
        <div className="flex flex-wrap items-center gap-3">
          {/* Artwork + Track metadata: while casting this bar sits where the
              mini player rests, so its art carries the mini player's job —
              tap it to open the full player (no-cover: the visible art must
              be the working button, never a dead cover over the real one). */}
          <button
            type="button"
            onClick={() => useMusicPlayerStore.getState().openOverlay("full")}
            aria-label={currentItem ? `Open full player for ${currentItem.title}` : "Open full player"}
            className={`flex min-w-0 flex-1 items-center gap-3 rounded-xl text-start ${FOCUS}`}
          >
            <div
              data-sensory-artwork="true"
              className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl border border-outline-soft bg-surface-container-highest"
            >
              {proxiedArt && !artFailed ? (
                <img
                  src={proxiedArt}
                  alt={currentItem ? `${currentItem.title} artwork` : ""}
                  onError={() => setArtFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : mediaKind === "video" ? (
                <Tv className="h-5 w-5 text-chrome-neutral-300" aria-hidden />
              ) : (
                <Music2 className="h-5 w-5 text-chrome-neutral-300" aria-hidden />
              )}
            </div>

            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-chrome-neutral-100">
                {currentItem?.title ?? "Connecting…"}
              </p>
              <p className="truncate text-xs text-chrome-neutral-300">
                {currentItem?.artist ?? activeDevice.model}
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 text-[11px] font-semibold text-chrome-neutral-200">
                <Cast className="h-3 w-3 shrink-0" aria-hidden />
                <span className="truncate">
                  {activeDevice.name} · {mediaKind === "video" ? "Video" : "Audio"}
                </span>
              </p>
            </div>
          </button>

          {/* Transport controls */}
          <div dir="ltr" className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void toggleShuffle()}
              aria-label={isShuffle ? "Disable shuffle" : "Enable shuffle"}
              aria-pressed={isShuffle}
              className={`grid h-8 w-8 place-items-center rounded-lg border transition-colors hover:bg-surface-container-highest ${
                isShuffle
                  ? "border-2 border-chrome-neutral-100 bg-surface-container-highest text-chrome-neutral-100"
                  : "border-transparent text-chrome-neutral-400"
              } ${FOCUS}`}
            >
              <Shuffle className="h-4 w-4" aria-hidden />
            </button>

            <button
              type="button"
              onClick={() => void previous()}
              aria-label="Previous track"
              className={`grid h-8 w-8 place-items-center rounded-lg text-chrome-neutral-200 hover:bg-surface-container-highest ${FOCUS}`}
            >
              <SkipBack className="h-4 w-4" fill="currentColor" aria-hidden />
            </button>

            <button
              type="button"
              onClick={() => void togglePlay()}
              aria-label={isPlaying ? "Pause cast playback" : "Play cast playback"}
              className={`grid h-10 w-10 place-items-center rounded-full border-2 border-chrome-neutral-100 bg-[var(--color-primary)] text-[var(--color-on-primary)] ${FOCUS}`}
            >
              {isBusy ? (
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
              ) : isPlaying ? (
                <Pause className="h-5 w-5" fill="currentColor" aria-hidden />
              ) : (
                <Play className="h-5 w-5 translate-x-px" fill="currentColor" aria-hidden />
              )}
            </button>

            <button
              type="button"
              onClick={() => void next()}
              aria-label="Next track"
              className={`grid h-8 w-8 place-items-center rounded-lg text-chrome-neutral-200 hover:bg-surface-container-highest ${FOCUS}`}
            >
              <SkipForward className="h-4 w-4" fill="currentColor" aria-hidden />
            </button>

            <button
              type="button"
              onClick={() => void cycleRepeat()}
              aria-label={`Cycle repeat mode (current: ${repeatLabel})`}
              aria-pressed={repeatMode !== "none"}
              className={`flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition-colors hover:bg-surface-container-highest ${
                repeatMode !== "none"
                  ? "border-2 border-chrome-neutral-100 bg-surface-container-highest text-chrome-neutral-100"
                  : "border-transparent text-chrome-neutral-400"
              } ${FOCUS}`}
            >
              {repeatMode === "one" ? (
                <Repeat1 className="h-4 w-4" aria-hidden />
              ) : (
                <Repeat className="h-4 w-4" aria-hidden />
              )}
              <span>{repeatMode === "one" ? "1" : repeatMode === "all" ? "All" : "Off"}</span>
            </button>
          </div>

          {/* Volume + Queue + Stop */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void toggleMute()}
              aria-label={muted ? "Unmute Chromecast" : "Mute Chromecast"}
              aria-pressed={muted}
              className={`grid h-8 w-8 place-items-center rounded-lg border border-outline-soft text-chrome-neutral-200 hover:bg-surface-container-highest ${FOCUS}`}
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-4 w-4" aria-hidden />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              aria-label="Chromecast volume"
              onChange={(event) => void setVolume(Number(event.target.value))}
              className={`h-1.5 w-20 cursor-pointer accent-[var(--color-primary)] ${FOCUS}`}
            />

            <button
              type="button"
              onClick={() => setQueueOpen((open) => !open)}
              aria-label="Toggle cast queue"
              aria-expanded={queueOpen}
              aria-pressed={queueOpen}
              className={`grid h-8 w-8 place-items-center rounded-lg border hover:bg-surface-container-highest ${
                queueOpen
                  ? "border-2 border-chrome-neutral-100 bg-surface-container-highest"
                  : "border-outline-soft"
              } ${FOCUS}`}
            >
              <ListMusic className="h-4 w-4" aria-hidden />
            </button>

            <button
              type="button"
              onClick={() => void stopCast()}
              aria-label="Stop casting and return playback to this device"
              className={`flex h-8 items-center gap-1.5 rounded-lg border-2 border-chrome-neutral-200 px-2.5 text-xs font-semibold hover:bg-surface-container-highest ${FOCUS}`}
            >
              <Square className="h-3 w-3" fill="currentColor" aria-hidden />
              <span>Stop</span>
            </button>
          </div>
        </div>

        {/* Seek bar */}
        <div className="mt-2.5 flex items-center gap-2.5 text-[11px] tabular-nums text-chrome-neutral-300">
          <span>{formatClock(clampedTime)}</span>
          <input
            type="range"
            min={0}
            max={effectiveDuration > 0 ? effectiveDuration : 1}
            step={1}
            value={clampedTime}
            disabled={effectiveDuration <= 0}
            aria-label="Seek cast playback position"
            onChange={(event) => void seek(Number(event.target.value))}
            className={`h-1.5 flex-1 cursor-pointer accent-[var(--color-primary)] disabled:opacity-40 ${FOCUS}`}
          />
          <span>{formatClock(effectiveDuration)}</span>
        </div>
      </div>
    </div>
  );
}
