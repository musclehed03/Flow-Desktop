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
import { SETTINGS } from "../../../lib/settings/schema";
import { resolveStreamInfo } from "../../../lib/streamResolution";
import { useAppSettingsStore } from "../../../store/useAppSettingsStore";
import { useMusicPlayerStore } from "../../../store/useMusicPlayerStore";
import { useUiStore } from "../../../store/useUiStore";

const RESOLVE_TIMEOUT_MS = 12_000;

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
  const videoRef = useRef<HTMLVideoElement>(null);
  const [source, setSource] = useState<InlinePreviewSource | null>(null);
  const [loading, setLoading] = useState(true);
  const initialTimeRef = useRef<number>(useMusicPlayerStore.getState().progress);
  const initialPlayingRef = useRef<boolean>(useMusicPlayerStore.getState().isPlaying);
  const appliedStartRef = useRef(false);
  const [popout, setPopout] = useState<Rect | null>(null);
  const [stageFullscreen, setStageFullscreen] = useState(false);
  const enterStageFullscreen = () => { setPopout(null); setStageFullscreen(true); void setMusicFullscreen(true); };
  const exitStageFullscreen = () => { setStageFullscreen(false); void setMusicFullscreen(false); };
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

  useEffect(() => {
    initialTimeRef.current = useMusicPlayerStore.getState().progress;
    initialPlayingRef.current = useMusicPlayerStore.getState().isPlaying;
    appliedStartRef.current = false;
    setSource(null);
    setLoading(true);

    let cancelled = false;
    resolveStreamInfo(videoId, { timeoutMs: RESOLVE_TIMEOUT_MS })
      .then((info) => {
        if (cancelled) return;
        const picked = inlinePreviewSource(info);
        if (!picked) {
          useUiStore.getState().showToast({ variant: "error", message: getString("official_video_stream_failed") });
          useMusicPlayerStore.getState().exitOfficialVideo();
          return;
        }
        setSource(picked);
      })
      .catch(() => {
        if (cancelled) return;
        useUiStore.getState().showToast({ variant: "error", message: getString("official_video_stream_failed") });
        useMusicPlayerStore.getState().exitOfficialVideo();
      });

    return () => {
      cancelled = true;
    };
  }, [videoId]);

  useEffect(() => {
    const video = videoRef.current;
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
  }, [videoId]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !source) return;

    const fail = () => {
      useUiStore.getState().showToast({ variant: "error", message: getString("official_video_stream_failed") });
      useMusicPlayerStore.getState().exitOfficialVideo();
    };

    const applyInitialPosition = () => {
      if (appliedStartRef.current) return;
      appliedStartRef.current = true;
      const startAt = initialTimeRef.current;
      if (startAt > 0.25 && (!Number.isFinite(video.duration) || startAt < video.duration - 0.5)) {
        try {
          video.currentTime = startAt;
        } catch {
          // Ignore seek errors before media is seekable.
        }
      }
      if (initialPlayingRef.current) {
        void video.play().catch(() => undefined);
      } else {
        video.pause();
      }
      setLoading(false);
    };

    video.addEventListener("loadedmetadata", applyInitialPosition);
    video.addEventListener("error", fail);

    if (source.kind === "direct") {
      video.src = source.url;
      if (video.readyState >= 1) applyInitialPosition();
      return () => {
        video.removeEventListener("loadedmetadata", applyInitialPosition);
        video.removeEventListener("error", fail);
        video.pause();
        video.removeAttribute("src");
        video.load();
      };
    }

    const player = createProxiedDashPlayer(source.url, {
      abr: { limitBitrateByPortal: true, usePixelRatioInLimitBitrateByPortal: true },
      buffer: { bufferTimeDefault: 8, bufferToKeep: 20 },
    });
    const events = dashjs.MediaPlayer.events;
    const onManifestLoaded = (event: unknown) => {
      const start = pickDashStart({
        selected: null,
        tracks: manifestVideoTracks((event as { data?: unknown } | null)?.data).filter(
          (track) => !track.codec || supportsCodec(track.codec),
        ),
        preferredCodec: useAppSettingsStore.getState().values[SETTINGS.DEFAULT_VIDEO_CODEC] ?? "H.264",
        speedKbps: readMeasuredSpeedKbps(),
      });
      if (start.bitrateKbps) {
        player.updateSettings({ streaming: { abr: { initialBitrate: { video: start.bitrateKbps } } } });
      }
      if (start.setId) {
        player.setInitialMediaSettingsFor("video", { id: start.setId });
      }
    };
    player.on(events.MANIFEST_LOADED, onManifestLoaded);
    player.on(events.FRAGMENT_LOADING_COMPLETED, recordVideoSegmentSpeed);
    player.on(events.ERROR, fail);
    player.initialize(video, source.url, initialPlayingRef.current);

    return () => {
      video.removeEventListener("loadedmetadata", applyInitialPosition);
      video.removeEventListener("error", fail);
      player.off(events.MANIFEST_LOADED, onManifestLoaded);
      player.off(events.FRAGMENT_LOADING_COMPLETED, recordVideoSegmentSpeed);
      player.off(events.ERROR, fail);
      player.reset();
    };
  }, [source]);

  const store = () => useMusicPlayerStore.getState();

  return (
    <div
      data-official-video-stage="true"
      data-stage-fullscreen={stageFullscreen ? "true" : undefined}
      className={`${stageModeClass(stageFullscreen ? "fullscreen" : popout ? "popout" : "inline")} overflow-hidden bg-black transition-opacity duration-[625ms]`}
      style={popout ? { left: popout.x, top: popout.y, width: popout.width, height: popout.height } : undefined}
    >
      <video
        ref={videoRef}
        poster={poster}
        playsInline
        aria-label={title}
        onClick={() => store().togglePlay()}
        onPlay={() => store()._reflectPlaying(true)}
        onPause={() => store()._reflectPlaying(false)}
        onWaiting={() => {
          setLoading(true);
          store()._setBuffering(true);
        }}
        onPlaying={() => {
          setLoading(false);
          store()._setBuffering(false);
        }}
        onDurationChange={(e) => store()._syncTime(e.currentTarget.currentTime, e.currentTarget.duration)}
        onSeeked={(e) => store()._syncTime(e.currentTarget.currentTime, e.currentTarget.duration)}
        onTimeUpdate={(e) => store()._syncTime(e.currentTarget.currentTime, e.currentTarget.duration)}
        onEnded={() => store().handleEnded()}
        className="h-full w-full cursor-pointer object-contain"
      />
      <div className="absolute right-3 top-3 flex gap-2">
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
        <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/40">
          <Loader2 className="h-8 w-8 animate-spin text-white" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
