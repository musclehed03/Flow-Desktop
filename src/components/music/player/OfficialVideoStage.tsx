import { useEffect, useRef, useState } from "react";
import * as dashjs from "dashjs";
import { Loader2, Maximize2, Minimize2, PictureInPicture2 } from "lucide-react";

import { createProxiedDashPlayer } from "../../../lib/dashSetup";
import { manifestVideoTracks, pickDashStart, readMeasuredSpeedKbps, recordVideoSegmentSpeed } from "../../../lib/dashStartQuality";
import { getString } from "../../../lib/i18n/index";
import { inlinePreviewSource, type InlinePreviewSource } from "../../../lib/inlinePreview";
import { registerOfficialVideoController } from "../../../lib/officialVideoPlayback";
import { setMusicFullscreen } from "../../../lib/musicPresentation";
import { defaultPopoutRect, resizePopout, shouldSnapFullscreen, stageModeClass, type Edge, type Rect } from "../../../lib/officialVideoPopout";
import { officialVideoFailureLedger } from "../../../lib/officialVideoFailureLedger";
import { useChromeHide } from "../../../lib/player/chromeHideContext";
import { SETTINGS } from "../../../lib/settings/schema";
import { resolveStreamInfo } from "../../../lib/streamResolution";
import { useAppSettingsStore } from "../../../store/useAppSettingsStore";
import { useMusicPlayerStore } from "../../../store/useMusicPlayerStore";
import { useUiStore } from "../../../store/useUiStore";

const RESOLVE_TIMEOUT_MS = 12_000;
/** Cross-dissolve length for local video→video transitions (Defect I). */
const VIDEO_DISSOLVE_MS = 900;
/**
 * How long the incoming video may take to become ready before the
 * transition falls back to a clean cut. The dissolve is opportunistic:
 * it must never hold the run hostage, produce a black frame, or leave
 * dead air — a missed window is just today's clean cut.
 */
const DISSOLVE_READY_TIMEOUT_MS = 2_500;

type DashPlayer = ReturnType<typeof createProxiedDashPlayer>;

interface StageSlot {
  player: DashPlayer | null;
  detach: (() => void) | null;
}

function supportsCodec(codec: string): boolean {
  return (
    typeof MediaSource === "undefined" ||
    typeof MediaSource.isTypeSupported !== "function" ||
    MediaSource.isTypeSupported(codec)
  );
}

interface OfficialVideoStageProps {
  videoId: string;
  poster?: string;
  title: string;
}

/**
 * In-place official music video playback surface inside Now Playing's artwork stage.
 * Preserves the music queue, index, and playback position, and bridges play/pause/seek/volume
 * directly to `useMusicPlayerStore`.
 */
export function OfficialVideoStage({ videoId, poster, title }: OfficialVideoStageProps) {
  const [source, setSource] = useState<InlinePreviewSource | null>(null);
  const [loading, setLoading] = useState(true);
  const initialTimeRef = useRef<number>(useMusicPlayerStore.getState().progress);
  const initialPlayingRef = useRef<boolean>(useMusicPlayerStore.getState().isPlaying);
  // Two video elements (Defect I cross-dissolve): the FRONT element is
  // the one the store hears and drives; the BACK element exists only to
  // preload the incoming track during a transition and is fully
  // released the moment the dissolve completes. Presentation layering
  // only — still one player, one queue, one store.
  const elARef = useRef<HTMLVideoElement>(null);
  const elBRef = useRef<HTMLVideoElement>(null);
  const slotsRef = useRef<StageSlot[]>([
    { player: null, detach: null },
    { player: null, detach: null },
  ]);
  const [frontIdx, setFrontIdx] = useState(0);
  const frontIdxRef = useRef(0);
  const [frontEpoch, setFrontEpoch] = useState(0);
  const [dissolving, setDissolving] = useState(false);
  const displayedRef = useRef<{ videoId: string; url: string } | null>(null);
  const jobRef = useRef<{
    videoId: string;
    settled: boolean;
    timeout: ReturnType<typeof setTimeout> | null;
    endTimer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const slotEl = (idx: number) => (idx === 0 ? elARef.current : elBRef.current);
  const frontEl = () => slotEl(frontIdxRef.current);
  const [popout, setPopout] = useState<Rect | null>(null);
  // Fullscreen lives in the store (Defect H): this stage unmounts and
  // remounts on every track change, and local state dropped the run
  // back to the embedded view each time. The store flag survives.
  const stageFullscreen = useMusicPlayerStore((s) => s.videoStageFullscreen);
  const setStageFullscreen = useMusicPlayerStore((s) => s.setVideoStageFullscreen);
  const enterStageFullscreen = () => { setPopout(null); setStageFullscreen(true); void setMusicFullscreen(true); };
  const exitStageFullscreen = () => { setStageFullscreen(false); void setMusicFullscreen(false); };
  // Cursor + chrome hiding is the shared FullLayer idle-hide system
  // (Defects F+G): this stage only reports its buttons as controls (so
  // the hide stays pinned while the pointer is over them) and fades
  // them with the rest of the chrome.
  const chromeHide = useChromeHide();
  useEffect(() => {
    if (!stageFullscreen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") exitStageFullscreen(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stageFullscreen]);
  const dragRef = useRef<{ edge: Edge; x: number; y: number; rect: Rect } | null>(null);
  const startResize = (edge: Edge) => (e: React.PointerEvent) => {
    if (!popout) return; e.preventDefault(); e.stopPropagation();
    dragRef.current = { edge, x: e.clientX, y: e.clientY, rect: popout };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const moveResize = (e: React.PointerEvent) => {
    const d = dragRef.current; if (!d) return;
    const next = resizePopout(d.rect, d.edge, e.clientX - d.x, e.clientY - d.y, window.innerWidth, window.innerHeight);
    if (shouldSnapFullscreen(next, window.innerWidth, window.innerHeight)) { dragRef.current = null; enterStageFullscreen(); return; }
    setPopout(next);
  };

  /**
   * Every genuine presentation failure funnels through here (Defect J):
   * the failure is recorded against the track so the automatic re-entry
   * in setOfficialVideoResolution stops after the ledger's cap instead of
   * cycling resolve→mount→fail at full speed on a failing stream.
   */
  const failStage = () => {
    const state = useMusicPlayerStore.getState();
    const track = state.currentTrack;
    if (track) officialVideoFailureLedger.recordFailure(track.videoId ?? track.id, Date.now());
    useUiStore.getState().showToast({ variant: "error", message: getString("official_video_stream_failed") });
    state.exitOfficialVideo();
  };

  useEffect(() => {
    initialTimeRef.current = useMusicPlayerStore.getState().progress;
    initialPlayingRef.current = useMusicPlayerStore.getState().isPlaying;
    setSource(null);
    setLoading(true);

    let cancelled = false;
    resolveStreamInfo(videoId, { timeoutMs: RESOLVE_TIMEOUT_MS })
      .then((info) => {
        if (cancelled) return;
        const picked = inlinePreviewSource(info);
        if (!picked) {
          failStage();
          return;
        }
        setSource(picked);
      })
      .catch(() => {
        if (cancelled) return;
        failStage();
      });

    return () => {
      cancelled = true;
    };
  }, [videoId]);

  const detachSlot = (idx: number) => {
    const slot = slotsRef.current[idx];
    if (!slot) return;
    slot.detach?.();
    slot.detach = null;
    slot.player = null;
  };

  const failFront = () => {
    failStage();
  };

  /**
   * Attach a source to one slot's element. The front slot reports ready
   * at loadedmetadata (the historical behavior); the back (incoming)
   * slot only counts as ready at canplay, so a dissolve never fades to
   * an element with no decoded frame. Detach fully releases the slot:
   * dash instance reset, src cleared — no decoder outlives its window.
   */
  const attachToSlot = (
    idx: number,
    src: InlinePreviewSource,
    opts: {
      position: number;
      autoplay: boolean;
      muted: boolean;
      readyOnCanPlay: boolean;
      onReady: () => void;
      onFail: () => void;
    },
  ) => {
    const el = slotEl(idx);
    if (!el) return;
    detachSlot(idx);
    const slot = slotsRef.current[idx];
    if (!slot) return;
    let applied = false;
    let readyFired = false;
    const fireReady = () => {
      if (readyFired) return;
      readyFired = true;
      opts.onReady();
    };
    const applyStart = () => {
      if (applied) return;
      applied = true;
      const startAt = opts.position;
      if (startAt > 0.25 && (!Number.isFinite(el.duration) || startAt < el.duration - 0.5)) {
        try {
          el.currentTime = startAt;
        } catch {
          // Ignore seek errors before media is seekable.
        }
      }
      const st = useMusicPlayerStore.getState();
      el.muted = opts.muted;
      el.volume = opts.muted ? 0 : st.volume;
      if (opts.autoplay) {
        void el.play().catch(() => undefined);
      } else {
        el.pause();
      }
      if (!opts.readyOnCanPlay) fireReady();
    };
    const onLoadedMetadata = () => applyStart();
    const onCanPlay = () => {
      if (opts.readyOnCanPlay) fireReady();
    };
    const onError = () => opts.onFail();
    el.addEventListener("loadedmetadata", onLoadedMetadata);
    el.addEventListener("canplay", onCanPlay);
    el.addEventListener("error", onError);

    let player: DashPlayer | null = null;
    let onManifestLoaded: ((event: unknown) => void) | null = null;
    if (src.kind === "direct") {
      el.src = src.url;
      if (el.readyState >= 1) applyStart();
      if (opts.readyOnCanPlay && el.readyState >= 3) fireReady();
    } else {
      player = createProxiedDashPlayer(src.url, {
        abr: { limitBitrateByPortal: true, usePixelRatioInLimitBitrateByPortal: true },
        buffer: { bufferTimeDefault: 8, bufferToKeep: 20 },
      });
      slot.player = player;
      const events = dashjs.MediaPlayer.events;
      onManifestLoaded = (event: unknown) => {
        const start = pickDashStart({
          selected: null,
          tracks: manifestVideoTracks((event as { data?: unknown } | null)?.data).filter(
            (track) => !track.codec || supportsCodec(track.codec),
          ),
          preferredCodec: useAppSettingsStore.getState().values[SETTINGS.DEFAULT_VIDEO_CODEC] ?? "H.264",
          speedKbps: readMeasuredSpeedKbps(),
        });
        if (start.bitrateKbps) {
          player?.updateSettings({ streaming: { abr: { initialBitrate: { video: start.bitrateKbps } } } });
        }
        if (start.setId) {
          player?.setInitialMediaSettingsFor("video", { id: start.setId });
        }
      };
      player.on(events.MANIFEST_LOADED, onManifestLoaded);
      player.on(events.FRAGMENT_LOADING_COMPLETED, recordVideoSegmentSpeed);
      player.on(events.ERROR, onError);
      player.initialize(el, src.url, false);
    }

    slot.detach = () => {
      el.removeEventListener("loadedmetadata", onLoadedMetadata);
      el.removeEventListener("canplay", onCanPlay);
      el.removeEventListener("error", onError);
      if (player) {
        const events = dashjs.MediaPlayer.events;
        if (onManifestLoaded) player.off(events.MANIFEST_LOADED, onManifestLoaded);
        player.off(events.FRAGMENT_LOADING_COMPLETED, recordVideoSegmentSpeed);
        player.off(events.ERROR, onError);
        player.reset();
        if (slot.player === player) slot.player = null;
      }
      el.pause();
      el.removeAttribute("src");
      el.load();
    };
  };

  const cancelJob = () => {
    const job = jobRef.current;
    if (!job) return;
    job.settled = true;
    if (job.timeout) clearTimeout(job.timeout);
    if (job.endTimer) clearTimeout(job.endTimer);
    jobRef.current = null;
    detachSlot(1 - frontIdxRef.current);
    setDissolving(false);
  };

  /** Clean-cut attach on the front element — the fallback every failure lands on. */
  const attachFront = (src: InlinePreviewSource) => {
    cancelJob();
    attachToSlot(frontIdxRef.current, src, {
      position: initialTimeRef.current,
      autoplay: initialPlayingRef.current,
      muted: useMusicPlayerStore.getState().isMuted,
      readyOnCanPlay: false,
      onReady: () => setLoading(false),
      onFail: failFront,
    });
    displayedRef.current = { videoId, url: src.url };
  };

  const abortDissolve = (job: NonNullable<typeof jobRef.current>, src: InlinePreviewSource) => {
    if (job.settled || jobRef.current !== job) return;
    job.settled = true;
    if (job.timeout) clearTimeout(job.timeout);
    jobRef.current = null;
    detachSlot(1 - frontIdxRef.current);
    // Not ready in time (or the standby errored): clean cut, exactly
    // the pre-dissolve behavior — the run never waits on a dissolve.
    attachFront(src);
  };

  const promoteDissolve = (job: NonNullable<typeof jobRef.current>, src: InlinePreviewSource) => {
    if (job.settled || jobRef.current !== job) return;
    job.settled = true;
    if (job.timeout) clearTimeout(job.timeout);
    const back = 1 - frontIdxRef.current;
    const outgoing = frontEl();
    // The outgoing's tail must not sound over the incoming: mute it for
    // the whole fade; it is fully released when the fade completes.
    if (outgoing) outgoing.muted = true;
    frontIdxRef.current = back;
    setFrontIdx(back);
    setDissolving(true);
    const incoming = slotEl(back);
    const st = useMusicPlayerStore.getState();
    if (incoming) {
      incoming.muted = st.isMuted;
      incoming.volume = st.volume;
      if (st.isPlaying) {
        void incoming.play().catch(() => undefined);
      } else {
        incoming.pause();
      }
    }
    displayedRef.current = { videoId, url: src.url };
    setLoading(false);
    // The store's controller must drive the NEW front element now.
    setFrontEpoch((epoch) => epoch + 1);
    job.endTimer = setTimeout(() => {
      detachSlot(1 - frontIdxRef.current);
      setDissolving(false);
      if (jobRef.current === job) jobRef.current = null;
    }, VIDEO_DISSOLVE_MS + 60);
  };

  const startDissolve = (src: InlinePreviewSource) => {
    cancelJob();
    const back = 1 - frontIdxRef.current;
    const front = frontEl();
    // While the outgoing is still playing, its frame IS the content —
    // no spinner over it. A frozen end frame keeps the loading veil.
    if (front && !front.ended) setLoading(false);
    const job: NonNullable<typeof jobRef.current> = {
      videoId,
      settled: false,
      timeout: null,
      endTimer: null,
    };
    jobRef.current = job;
    job.timeout = setTimeout(() => abortDissolve(job, src), DISSOLVE_READY_TIMEOUT_MS);
    attachToSlot(back, src, {
      position: initialTimeRef.current,
      autoplay: true,
      muted: true,
      readyOnCanPlay: true,
      onReady: () => promoteDissolve(job, src),
      onFail: () => abortDissolve(job, src),
    });
  };

  // The controller always drives the front element; frontEpoch re-registers
  // it after a dissolve promotion swaps which element that is.
  useEffect(() => {
    const video = frontEl();
    if (!video) return;

    const { volume, isMuted } = useMusicPlayerStore.getState();
    video.volume = volume;
    video.muted = isMuted;

    return registerOfficialVideoController({
      play: () => video.play().catch(() => undefined),
      pause: () => video.pause(),
      seek: (seconds) => {
        if (Number.isFinite(seconds)) {
          video.currentTime = Math.max(0, seconds);
        }
      },
      setVolume: (nextVolume) => {
        video.volume = Math.max(0, Math.min(1, nextVolume));
      },
      setMuted: (nextMuted) => {
        video.muted = nextMuted;
      },
      getCurrentTime: () => (Number.isFinite(video.currentTime) ? video.currentTime : 0),
      getDuration: () => (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, frontEpoch]);

  // Transition driver: a new source for a new track either attaches
  // (first load) or attempts the cross-dissolve against what's on screen.
  useEffect(() => {
    if (!source) return;
    const displayed = displayedRef.current;
    if (displayed && displayed.videoId === videoId && displayed.url === source.url) return;
    if (!displayed) {
      attachFront(source);
      return;
    }
    startDissolve(source);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, videoId]);

  useEffect(
    () => () => {
      cancelJob();
      detachSlot(0);
      detachSlot(1);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const store = () => useMusicPlayerStore.getState();
  const isFront = (el: HTMLVideoElement) => el === frontEl();

  return (
    <div
      data-official-video-stage="true"
      data-stage-fullscreen={stageFullscreen ? "true" : undefined}
      className={`${stageModeClass(stageFullscreen ? "fullscreen" : popout ? "popout" : "inline")} overflow-hidden bg-black transition-opacity duration-[625ms]`}
      style={popout ? { left: popout.x, top: popout.y, width: popout.width, height: popout.height } : undefined}
    >
      {[0, 1].map((idx) => {
        const isFrontSlot = frontIdx === idx;
        return (
          <video
            key={idx}
            ref={idx === 0 ? elARef : elBRef}
            poster={poster}
            playsInline
            aria-label={isFrontSlot ? title : undefined}
            aria-hidden={!isFrontSlot}
            onClick={(e) => {
              if (isFront(e.currentTarget)) store().togglePlay();
            }}
            onPlay={(e) => {
              if (isFront(e.currentTarget)) store()._reflectPlaying(true);
            }}
            onPause={(e) => {
              if (isFront(e.currentTarget)) store()._reflectPlaying(false);
            }}
            onWaiting={(e) => {
              if (!isFront(e.currentTarget)) return;
              setLoading(true);
              store()._setBuffering(true);
            }}
            onPlaying={(e) => {
              if (!isFront(e.currentTarget)) return;
              setLoading(false);
              store()._setBuffering(false);
            }}
            onDurationChange={(e) => {
              if (isFront(e.currentTarget)) store()._syncTime(e.currentTarget.currentTime, e.currentTarget.duration);
            }}
            onSeeked={(e) => {
              if (isFront(e.currentTarget)) store()._syncTime(e.currentTarget.currentTime, e.currentTarget.duration);
            }}
            onTimeUpdate={(e) => {
              if (isFront(e.currentTarget)) store()._syncTime(e.currentTarget.currentTime, e.currentTarget.duration);
            }}
            onEnded={(e) => {
              if (isFront(e.currentTarget)) store().handleEnded();
            }}
            className="absolute inset-0 h-full w-full cursor-pointer object-contain"
            style={{
              // The front element is on top and opaque; the back is
              // transparent. At a promotion the roles swap under an
              // active transition, so the incoming fades in over the
              // outgoing — a true cross-dissolve, not a cut.
              opacity: isFrontSlot ? 1 : 0,
              transition: dissolving ? `opacity ${VIDEO_DISSOLVE_MS}ms ease-in-out` : "none",
              zIndex: isFrontSlot ? 2 : 1,
            }}
          />
        );
      })}
      <div
        // z-10, above both video slots (front z-2, back z-1): since the
        // Defect I dissolve gave the slots positive z-indexes, a z-auto
        // cluster here paints AND hit-tests UNDER the front video — the
        // expand/pop-out clicks landed on the video's togglePlay instead
        // (founder defect 2026-12-31: expand paused, never fullscreened).
        className={`absolute end-3 top-3 z-10 flex gap-2 transition-opacity duration-300 ${chromeHide.hidden ? "pointer-events-none opacity-0" : "opacity-100"}`}
        onPointerEnter={() => {
          chromeHide.setControlsHover(true);
          chromeHide.reveal();
        }}
        onPointerLeave={() => {
          chromeHide.setControlsHover(false);
          chromeHide.reveal();
        }}
      >
        <button type="button" aria-label={popout ? "Restore player" : "Pop out player"} data-tooltip={popout ? "Restore player" : "Pop out player"}
          onClick={() => setPopout(popout ? null : defaultPopoutRect(window.innerWidth, window.innerHeight))}
          className="rounded-full bg-black/60 p-2.5 text-white">{popout ? <Minimize2 size={20} /> : <PictureInPicture2 size={20} />}</button>
        <button type="button" aria-label={stageFullscreen ? "Exit fullscreen" : "Fullscreen"} data-tooltip={stageFullscreen ? "Exit fullscreen" : "Fullscreen"}
          onClick={() => (stageFullscreen ? exitStageFullscreen() : enterStageFullscreen())}
          className="rounded-full bg-black/60 p-2.5 text-white">{stageFullscreen ? <Minimize2 size={20} /> : <Maximize2 size={20} />}</button>
      </div>
      {popout && (["n","s","e","w","ne","nw","se","sw"] as Edge[]).map((edge) => (
        <div key={edge} role="separator" aria-label={`Resize pop-out ${edge}`} data-resize-edge={edge}
          onPointerDown={startResize(edge)} onPointerMove={moveResize} onPointerUp={() => { dragRef.current = null; }}
          className="absolute z-10 touch-none"
          style={{
            ...(edge.includes("n") ? { top: 0 } : edge.includes("s") ? { bottom: 0 } : { top: 44, bottom: 44 }),
            ...(edge.includes("w") ? { left: 0 } : edge.includes("e") ? { right: 0 } : { left: 44, right: 44 }),
            width: edge.length === 2 || edge === "e" || edge === "w" ? 44 : undefined,
            height: edge.length === 2 || edge === "n" || edge === "s" ? 44 : undefined,
            cursor: edge === "n" || edge === "s" ? "ns-resize" : edge === "e" || edge === "w" ? "ew-resize" : edge === "ne" || edge === "sw" ? "nesw-resize" : "nwse-resize",
          }} />
      ))}
      {loading && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-black/40">
          <Loader2 className="h-8 w-8 animate-spin text-white" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
