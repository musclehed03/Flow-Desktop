import { releaseVideoAnalyser, videoAnalyser } from "../../lib/audio/videoAnalyser";
import { toggleMusicFullscreen } from "../../lib/musicPresentation";
import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { getString } from '../../lib/i18n/index';
import { AudioLines, X, Maximize2, Brain, ListMusic, SlidersHorizontal, GripHorizontal, RotateCcw } from 'lucide-react';
import { useVisualizerConfig, useVisualizerUi, openVisualizerCustomizer, closeVisualizer } from '../../lib/useVisualizer';
import { useBoolPref } from '../../lib/usePreference';
import { SETTINGS } from '../../lib/settings/schema';
import { VisualizerCanvas } from './VisualizerCanvas';
import { useMusicPlayerStore } from '../../store/useMusicPlayerStore';
import { usePlayerStore } from '../../store/usePlayerStore';
import { PlayerTransportControls, PlayerVolumeControl } from '../player/SharedPlayerControls';
import { Slider } from '../ui/Slider';
import { requestVideoSeek } from '../../lib/playerEvents';
import { useSurfaceLayout } from '../../lib/useSurfaceLayout';
import { SURFACE_DOCK_KEEP_OUT } from '../../lib/surfaceLayout';
import { usePlayerButton } from '../../lib/playerButtons';

const VISUALIZER_CONSTRAINTS = { minWidth: 280, minHeight: 140, margin: 12 } as const;

const VisualizerCustomizerPanel = lazy(() => import('./VisualizerCustomizerPanel'));

export function VisualizerToggle({ surface }: { surface: 'music' | 'video' }) {
  const [config, saveConfig] = useVisualizerConfig();
  const customizerOpen = useVisualizerUi((state) => state.open);
  const active = config.enabled;
  const label = getString(active ? 'visualizer_toggle_off' : 'visualizer_toggle_on');
  const toggle = () => {
    const nextEnabled = !active;
    if (nextEnabled) {
      if (surface === 'video') {
        useVisualizerUi.setState({ surface: 'video' });
        void videoAnalyser().then((analyser) => useVisualizerUi.setState({ surface: 'video', analyser }));
      } else {
        useVisualizerUi.setState({ surface: 'music' });
      }
    } else if (surface === 'video' && !customizerOpen) {
      useVisualizerUi.setState({ analyser: null });
      void releaseVideoAnalyser();
    }
    saveConfig({ ...config, enabled: nextEnabled });
  };
  return <button
    type="button"
    data-visualizer-toggle="true"
    data-visualizer-active={active ? "true" : "false"}
    data-player-control="visualizer"
    aria-label={label}
    aria-pressed={active}
    data-tooltip={label}
    data-tooltip-detail={getString('visualizer_toggle_detail')}
    onClick={toggle}
    className={`visualizer-toggle-btn grid h-10 w-10 place-items-center rounded-full border ${active ? 'border-primary bg-primary text-on-primary' : 'border-outline-variant bg-surface-container text-on-surface'}`}
  >
    <AudioLines size={18} />
  </button>;
}
export function VisualizerArtwork({ children, size }: { children: ReactNode; size?: number }) {
  const [config] = useVisualizerConfig();
  const [simple] = useBoolPref(SETTINGS.SIMPLIFIED_VIEW_ENABLED);
  const [focus] = useBoolPref(SETTINGS.SENSORY_FOCUS_ENABLED);
  return config.enabled && config.mode === 'inline' && !simple && !focus
    ? <div className={size ? "aspect-square shrink-0" : "aspect-square w-[min(480px,50vh,40vw)]"} style={size ? { width: size, height: size } : undefined}><VisualizerCanvas config={config} surface="music" /></div> : children;
}

export function Visualizers() {
  const [config, saveConfig] = useVisualizerConfig();
  const acknowledged = useVisualizerUi((state) => state.consented);
  const open = useVisualizerUi((state) => state.open);
  const openerElement = useVisualizerUi((state) => state.opener);
  const surface = useVisualizerUi((state) => state.surface);
  const [simple] = useBoolPref(SETTINGS.SIMPLIFIED_VIEW_ENABLED);
  const [focus] = useBoolPref(SETTINGS.SENSORY_FOCUS_ENABLED);
  const showDeviantControls = usePlayerButton("deviantControls");
  const music = useMusicPlayerStore((state) => state.currentTrack);
  const video = usePlayerStore((state) => state.currentVideo);
  const musicPlaying = useMusicPlayerStore((state) => state.isPlaying);
  const videoPlaying = usePlayerStore((state) => state.isPlaying);
  const musicProgress = useMusicPlayerStore((state) => state.progress);
  const musicDuration = useMusicPlayerStore((state) => state.duration);
  const musicVolume = useMusicPlayerStore((state) => state.volume);
  const musicMuted = useMusicPlayerStore((state) => state.isMuted);
  const videoProgress = usePlayerStore((state) => state.currentTime);
  const videoDuration = usePlayerStore((state) => state.duration);
  const videoVolume = usePlayerStore((state) => state.volume);
  const videoMuted = usePlayerStore((state) => state.muted);
  const musicFullscreen = useMusicPlayerStore((state) => state.musicFullscreen);
  const videoFullscreen = usePlayerStore((state) => state.isVideoFullscreen);
  const opener = useRef<HTMLElement | null>(null);
  const miniSurface = useSurfaceLayout('visualizer-mini', () => ({
    x: Math.max(12, window.innerWidth - 332), y: Math.max(12, window.innerHeight - SURFACE_DOCK_KEEP_OUT - 216), width: 320, height: 216,
  }), VISUALIZER_CONSTRAINTS);
  opener.current = openerElement;
  useEffect(() => {
    if (music) useVisualizerUi.setState({ surface: 'music' });
    else if (video && config.enabled) void videoAnalyser().then((analyser) => useVisualizerUi.setState({ surface: 'video', analyser }));
  }, [music?.id, video?.id, config.enabled]);
  const close = () => closeVisualizer();
  useEffect(() => {
    if (!config.enabled || config.mode !== 'fullscreen') return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !open) { event.preventDefault(); event.stopImmediatePropagation(); saveConfig({ ...config, enabled: false }); } };
    window.addEventListener('keydown', escape, true); return () => window.removeEventListener('keydown', escape, true);
  }, [config.enabled, config.mode, open]);
  const update = saveConfig;
  const activePlaying = surface === 'music' ? musicPlaying : videoPlaying;
  const activeProgress = surface === 'music' ? musicProgress : videoProgress;
  const activeDuration = surface === 'music' ? musicDuration : videoDuration;
  const activeVolume = surface === 'music' ? musicVolume : videoVolume;
  const activeMuted = surface === 'music' ? musicMuted : videoMuted;
  const seek = (seconds: number) => surface === 'music'
    ? useMusicPlayerStore.getState().seek(seconds)
    : requestVideoSeek(seconds);
  const openQueue = () => {
    if (config.mode === 'fullscreen') update({ ...config, mode: 'mini' });
    if (surface === 'music') useMusicPlayerStore.getState().openOverlay('queue');
    else {
      const player = usePlayerStore.getState();
      player.setIsQueuePanelOpen(true);
      player.expandVideoPlayer();
      window.dispatchEvent(new CustomEvent('flow-video-expand-request'));
    }
  };
  const visible = config.enabled && !simple && !focus && (surface === 'music' ? !!music : !!video);
  const floating = visible && config.mode !== 'docked' && (config.mode !== 'inline' || surface === 'video');
  return <>
    {visible && !acknowledged && <section role="alert" data-sensory-essential="true" style={{ bottom: "calc(7rem + var(--visualizer-dock-height, 0px))" }} className="fixed end-4 z-[590] max-w-sm rounded-2xl border border-outline-variant bg-background p-4 text-on-surface"><p>{getString('visualizer_advisory')}</p><button type="button" className="mt-2 rounded-full border border-outline-variant px-3 py-2" onClick={openVisualizerCustomizer}>{getString('visualizer_review')}</button></section>}
    {floating && <section aria-label={getString('visualizer_title')} data-sensory-essential="true"
      style={config.mode === 'fullscreen' ? undefined : { left: miniSurface.layout.x, top: miniSurface.layout.y, width: miniSurface.layout.width, height: miniSurface.layout.height }}
      className={config.mode === 'fullscreen' ? 'fixed inset-0 z-[580] flex flex-col bg-background p-4 text-on-surface' : 'fixed z-[80] flex flex-col overflow-hidden rounded-2xl border border-outline-variant bg-background text-on-surface'}>
      {/* Canvas owns the top of the panel; the controls live in their own bar
          underneath it (fixes batch #1). Nothing floats over the visualizer. */}
      <div className="min-h-0 flex-1 p-2"><VisualizerCanvas config={config} /></div>
      <div className={config.mode === 'fullscreen' ? 'mt-3 flex shrink-0 flex-wrap items-center gap-2 rounded-2xl border border-outline-variant bg-surface-container p-2' : 'flex shrink-0 flex-wrap items-center gap-2 border-t border-outline-variant bg-surface-container p-2'}>
        {config.mode !== 'fullscreen' && <>
          <button type="button" aria-label={getString('surface_drag')} title={getString('surface_drag')} onPointerDown={miniSurface.beginMove} onKeyDown={miniSurface.keyboardMove} className="grid h-8 w-8 touch-none place-items-center rounded-full"><GripHorizontal size={18} /></button>
          <button type="button" aria-label={getString('surface_reset')} title={getString('surface_reset')} onClick={miniSurface.reset} className="grid h-8 w-8 place-items-center rounded-full"><RotateCcw size={17} /></button>
        </>}
        <PlayerTransportControls
          isPlaying={activePlaying}
          onPrevious={() => surface === 'music' ? useMusicPlayerStore.getState().previous() : usePlayerStore.getState().playPrevious()}
          onTogglePlay={() => surface === 'music' ? useMusicPlayerStore.getState().togglePlay() : usePlayerStore.getState().setIsPlaying(!usePlayerStore.getState().isPlaying)}
          onNext={() => surface === 'music' ? useMusicPlayerStore.getState().next() : usePlayerStore.getState().playNext(true)}
          labels={{ previous: getString('sensory_player_previous'), play: getString('sensory_player_play'), pause: getString('sensory_player_pause'), next: getString('sensory_player_next') }}
        />
        <div className="w-24" data-player-control="seek">
          <Slider aria-label={getString('sensory_player_seek')} min={0} max={Math.max(1, activeDuration)} step={1} value={Math.min(activeProgress, Math.max(1, activeDuration))} onChange={seek} />
        </div>
        <PlayerVolumeControl
          volume={activeVolume}
          muted={activeMuted}
          onToggleMute={() => surface === 'music' ? useMusicPlayerStore.getState().toggleMute() : usePlayerStore.getState().setMuted((value) => !value)}
          onVolumeChange={(value) => {
            if (surface === 'music') {
              const player = useMusicPlayerStore.getState();
              player.setVolume(value);
              if (player.isMuted && value > 0) player.toggleMute();
            } else {
              const player = usePlayerStore.getState();
              player.setVolume(value);
              player.setMuted(value === 0);
            }
          }}
          labels={{ mute: getString('sensory_player_mute'), unmute: getString('sensory_player_unmute'), volume: getString('sensory_player_volume') }}
        />
        <button type="button" data-player-control="queue" aria-label={getString('sensory_player_queue')} className="grid h-8 w-8 place-items-center rounded-full" onClick={openQueue}><ListMusic size={18} /></button>
        <button type="button" data-player-control="fullscreen" aria-label={getString('visualizer_fullscreen')} aria-pressed={surface === 'music' ? musicFullscreen : videoFullscreen} className="grid h-8 w-8 place-items-center rounded-full" onClick={() => { if (surface === 'music') void toggleMusicFullscreen(); else usePlayerStore.getState().setIsVideoFullscreen(!usePlayerStore.getState().isVideoFullscreen); }}><Maximize2 size={18} /></button>
        {showDeviantControls && <button type="button" data-player-control="deviant-controls" aria-label={getString('sensory_controls')} aria-haspopup="dialog" className="grid h-8 w-8 place-items-center rounded-full" onClick={() => document.querySelector<HTMLButtonElement>('[aria-controls="deviant-controls-dialog"]')?.click()}><Brain size={18} /></button>}
        <button type="button" data-player-control="visualizer" aria-label={getString('visualizer_customize')} aria-haspopup="dialog" className="grid h-8 w-8 place-items-center rounded-full" onClick={openVisualizerCustomizer}><SlidersHorizontal size={18} /></button>
        <button type="button" aria-label={getString('visualizer_close')} onClick={() => update({ ...config, enabled: false })}><X size={18} /></button>
      </div>
      {config.mode !== 'fullscreen' && <div role="separator" tabIndex={0} aria-label={getString('surface_resize')} onPointerDown={miniSurface.beginResize} onKeyDown={miniSurface.keyboardResize} className="absolute bottom-0 end-0 z-20 h-5 w-5 cursor-nwse-resize focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" />}
    </section>}
    {open && <Suspense fallback={<p role="status" className="fixed end-4 top-4 z-[620] rounded-lg bg-surface-container p-3 text-on-surface">{getString('visualizer_loading')}</p>}>
      <VisualizerCustomizerPanel config={config} openerRef={opener} onChange={saveConfig} onClose={close} />
    </Suspense>}
  </>;
}
