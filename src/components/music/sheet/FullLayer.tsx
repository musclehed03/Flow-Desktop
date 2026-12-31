import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, motion, useMotionValueEvent, useTransform, type MotionValue } from "framer-motion";
import { ChevronDown, Headphones, ListMusic, Mic2, Minimize2, SlidersHorizontal, Volume2, VolumeX, X } from "lucide-react";

import { useMusicPlayerStore } from "../../../store/useMusicPlayerStore";
import { useAudioOnlyMode } from "../../../lib/player/audioOnlyMode";
import { clearPlayer } from "../../../lib/player/clearPlayer";
import { useMusicPlayerError } from "../../../lib/useMusicPlayerError";
import { useCoverAppContent } from "../../../lib/useCoverAppContent";
import { useMusicPlayerKeyboard } from "../../../lib/useMusicPlayerKeyboard";
import { useElementSize } from "../../../lib/useElementSize";
import { computePlayerViewportLayout } from "../../../lib/music/playerLayout";
import { useMediaQuery } from "../../../lib/useMediaQuery";
import { useBoolPref } from "../../../lib/usePreference";
import { SETTINGS } from "../../../lib/settings/schema";
import { useMusicWheelVolume } from "../../../lib/useMusicWheelVolume";
import { useVolumeFeedback } from "../../../lib/useVolumeFeedback";
import { VolumeFeedbackPill } from "../../ui/VolumeFeedbackPill";
import { PlayerErrorState } from "../../ui/PlayerErrorState";
import { getString } from "../../../lib/i18n/index";
import { ChromeHideContext, type ChromeHideState } from "../../../lib/player/chromeHideContext";
import { useControlsHideDelayRef } from "../../../lib/player/useControlsHideDelay";
import { HapticButton } from "../HapticButton";
import { MusicPresentationControls } from "../MusicPresentationControls";
import { MusicStreamQualitySeal } from "../StreamQualitySeal";
import { RelatedSongsToggle } from "../../radio/RelatedSongsSidebar";
import { VisualizerToggle } from "../../visualizer/Visualizers";
import { VisualizerDockStrip } from "../../visualizer/VisualizerDockStrip";
import { MusicScrubber } from "../MusicScrubber";
import { MusicQueuePane } from "../MusicQueuePane";
import { LyricsActionsMenu, MusicLyrics } from "../MusicLyrics";
import { AmbientBackdrop } from "../AmbientBackdrop";
import { LyricsCoverBackground } from "../lyrics/LyricsCoverBackground";
import { useLyricsBackground, useLyricsCover } from "../../../lib/lyrics/useLyricsCover";
import { EqPanel } from "../EqPanel";
import { useEqActive } from "../../../lib/audio/eq/useEqualizer";
import { VolumePopover } from "../VolumePopover";
import { AudioOutputDisplay } from "../../audio/AudioOutputDisplay";
import { PlayOnButton } from "../../playon/PlayOnButton";
import { CastButton } from "../../cast/CastButton";
import { MusicSleepTimerButton } from "../MusicSleepTimerButton";
import { LAYOUT_SPRING, NowPlayingColumn } from "../player/NowPlayingColumn";
import { VIDEO_COLUMN_CLASS } from "../../../lib/officialVideoPopout";
import { PlayerSidePane, type SidePaneTab } from "../player/PlayerSidePane";
import { PlayerTransport } from "../player/PlayerTransport";
import { GROUP_BUTTON, GROUP_BUTTON_ACTIVE, GroupItem, PlayerButtonGroup } from "../player/PlayerButtonGroup";
import { useArtworkSwatches } from "../../../lib/useArtworkSwatches";
import { useFullPlayerColors } from "../../../lib/usePlayerColors";
import { coverSurfaceVariables } from "../../../lib/playerColors";
import { upgradeMusicImageUrl } from "../../../lib/thumbnails";
import { useProxiedImageUrl } from "../../../lib/useProxiedImageUrl";
import { contentOpacity, contentRise, sheetOpacity, sheetProgress } from "../../../lib/musicSheet";
import { usePlayerDrag } from "../../../lib/useSheetDrag";
import { useMacTrafficLightsRoom } from "../../../lib/windowButtons";

const rgbCss = ({ r, g, b }: { r: number; g: number; b: number }) => `rgb(${r} ${g} ${b})`;

/** From this width the song keeps its column and Up next or the lyrics sit beside it, as on Android tablets. */
const WIDE_QUERY = "(min-width: 1100px)";

/**
 * The full player, laid out once at the window's size inside the sheet's card and moved by
 * `offsetX`/`offsetY` so it stays still on screen while the card around it grows and shrinks.
 */
export function FullLayer({ offsetX, offsetY }: { offsetX: MotionValue<number>; offsetY: MotionValue<number> }) {
  const currentTrack = useMusicPlayerStore((s) => s.currentTrack);
  const videoMode = useMusicPlayerStore((s) => s.videoMode);
  const viewState = useMusicPlayerStore((s) => s.viewState);
  const trafficLightsRoom = useMacTrafficLightsRoom();
  const eqEnabled = useEqActive();
  const volume = useMusicPlayerStore((s) => s.volume);
  const isMuted = useMusicPlayerStore((s) => s.isMuted);
  const isPlaying = useMusicPlayerStore((s) => s.isPlaying);
  const musicFullscreen = useMusicPlayerStore((s) => s.musicFullscreen);
  const { feedback: volumeFeedback, show: showVolumeFeedback } = useVolumeFeedback();
  const volumeWheelRef = useMusicWheelVolume<HTMLButtonElement>({ onFeedback: showVolumeFeedback });
  const setViewState = useMusicPlayerStore((s) => s.setViewState);
  const closeOverlay = useMusicPlayerStore((s) => s.closeOverlay);
  const [audioOnly, , toggleAudioOnly] = useAudioOnlyMode();

  const musicError = useMusicPlayerError();
  const [eqOpen, setEqOpen] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const volumeTriggerRef = useRef<HTMLElement | null>(null);
  const eqTriggerRef = useRef<HTMLElement | null>(null);
  const [lyricsExpanded, setLyricsExpanded] = useState(false);
  const wide = useMediaQuery(WIDE_QUERY);
  const [paneVisible, setPaneVisible] = useBoolPref(SETTINGS.MUSIC_SIDE_PANE_VISIBLE);
  const open = currentTrack !== null && viewState !== "dock";
  const isQueue = viewState === "queue";
  const isLyrics = viewState === "lyrics";
  /*
    Sample the URL the artwork actually renders, not the raw field: YouTube
    Music hands back protocol-relative and unsized image URLs, and a bare `//`
    src resolves against the Tauri page origin as http, which `img-src https:`
    then blocks — the load fails and the accent silently falls back to the
    theme colour. Going through the same helpers as `MusicArtwork` normalises
    the URL and reuses its cache entry instead of fetching a second copy.
  */
  const accentSrc = useProxiedImageUrl(upgradeMusicImageUrl(currentTrack?.thumbnail));
  const playerColors = useFullPlayerColors(useArtworkSwatches(accentSrc));

  const dialogRef = useRef<HTMLDivElement>(null);
  const { width: playerWidth, height: playerHeight } = useElementSize(dialogRef);
  const viewport = computePlayerViewportLayout(playerWidth, playerHeight);
  const groundOpacity = useTransform(sheetProgress, sheetOpacity);
  const innerOpacity = useTransform(sheetProgress, contentOpacity);
  const innerRise = useTransform(sheetProgress, contentRise);
  const drag = usePlayerDrag();

  // The page only goes away once the player has finished covering it.
  const [entered, setEntered] = useState(() => sheetProgress.get() >= 1);
  useMotionValueEvent(sheetProgress, "change", (progress) => setEntered(progress >= 1));
  useCoverAppContent(open && entered);

  useEffect(() => {
    if (!isLyrics) setLyricsExpanded(false);
  }, [isLyrics]);

  // Focus moves into the player when it opens and back to where it was when it closes.
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, [open]);

  const onEscape = useCallback(() => {
    if (volumeOpen) setVolumeOpen(false);
    else if (eqOpen) setEqOpen(false);
    else if (wide && lyricsExpanded) setLyricsExpanded(false);
    else return false;
    return true;
  }, [volumeOpen, eqOpen, wide, lyricsExpanded]);
  useMusicPlayerKeyboard(open, onEscape);

  // The one idle-hide system for fullscreen video (Defects F+G, mirroring
  // the Watch player's chrome pattern): after the shared hide delay with
  // no pointer or key activity, the top bar, the bottom controls, the
  // stage buttons and the cursor all hide together, and any activity
  // brings them all back. Nothing overlays the frame while hidden. Only
  // armed for a playing fullscreen video — paused, loading, an open
  // popover, or an error keeps the chrome up.
  const [chromeHidden, setChromeHidden] = useState(false);
  const chromeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chromeControlsHoverRef = useRef(false);
  const chromeHideDelayRef = useControlsHideDelayRef();
  const chromeCanHide =
    musicFullscreen && videoMode && isPlaying && !eqOpen && !volumeOpen && !musicError.errorInfo;
  const chromeCanHideRef = useRef(chromeCanHide);
  chromeCanHideRef.current = chromeCanHide;
  const revealChrome = useCallback(() => {
    setChromeHidden(false);
    if (chromeTimerRef.current) {
      clearTimeout(chromeTimerRef.current);
      chromeTimerRef.current = null;
    }
    if (!chromeCanHideRef.current) return;
    chromeTimerRef.current = setTimeout(() => {
      chromeTimerRef.current = null;
      if (chromeCanHideRef.current && !chromeControlsHoverRef.current) setChromeHidden(true);
    }, chromeHideDelayRef.current);
  }, [chromeHideDelayRef]);
  useEffect(() => {
    revealChrome();
  }, [chromeCanHide, revealChrome]);
  useEffect(
    () => () => {
      if (chromeTimerRef.current) clearTimeout(chromeTimerRef.current);
    },
    [],
  );
  const chromeHideValue = useMemo<ChromeHideState>(
    () => ({
      hidden: chromeHidden,
      reveal: revealChrome,
      setControlsHover: (hovering: boolean) => {
        chromeControlsHoverRef.current = hovering;
      },
    }),
    [chromeHidden, revealChrome],
  );

  const fullBleedLyrics = isLyrics && (!wide || lyricsExpanded);
  const sideTab: SidePaneTab = isLyrics ? "lyrics" : "queue";
  const showPane = wide && paneVisible;
  const lyricsBackground = useLyricsBackground();
  // The cover's colours are only worked out while lyrics drawn on them are on screen.
  const coverBehindLyrics = lyricsBackground !== "player" && isLyrics && (fullBleedLyrics || showPane);
  const lyricsCover = useLyricsCover(accentSrc, open && coverBehindLyrics);
  const lyricsOnCover = lyricsBackground !== "player" ? lyricsCover : null;
  const [paneCoverColors] = useBoolPref(SETTINGS.MUSIC_SIDE_PANE_COVER_COLORS);
  const paneSurface = useMemo(
    () => (paneCoverColors ? (coverSurfaceVariables(playerColors.colors) as CSSProperties) : undefined),
    [paneCoverColors, playerColors.colors],
  );
  // Immersive's cover sits beside the side pane, and moves behind the song once the pane is hidden.
  const artworkPlacement = !wide ? "top" : showPane && !fullBleedLyrics ? "start" : "center";

  // Asking for the queue or the lyrics from elsewhere (a key, the dock) brings a hidden pane back.
  // It follows the view only, so hiding the pane is never undone by the pane's own state.
  useEffect(() => {
    if (wide && (isQueue || isLyrics) && !paneVisible) setPaneVisible(true);
  }, [wide, viewState]);

  // Hiding leaves the plain player, so the queue and lyrics buttons read as off.
  const hidePane = () => {
    setPaneVisible(false);
    setViewState("full");
  };
  const queueShown = wide ? showPane && sideTab === "queue" && !fullBleedLyrics : isQueue;
  const lyricsShown = wide ? isLyrics && (fullBleedLyrics || showPane) : isLyrics;
  const onQueueButton = () => {
    if (!wide) setViewState(isQueue ? "full" : "queue");
    else if (queueShown) hidePane();
    else {
      setPaneVisible(true);
      setViewState("queue");
    }
  };
  const onLyricsButton = () => {
    if (!wide || fullBleedLyrics) setViewState(isLyrics ? "full" : "lyrics");
    else if (lyricsShown) hidePane();
    else {
      setPaneVisible(true);
      setViewState("lyrics");
    }
  };
  const muted = isMuted || volume === 0;

  // Android draws the lyrics in the player's primary, checked against the surface behind them.
  const lyricsView = (variant: "full" | "pane", className: string) => (
    <div data-sheet-drag-ignore className={className}>
      <MusicLyrics
        track={currentTrack}
        variant={variant}
        accent={playerColors.colors.roles.primary}
        backdrop={lyricsOnCover ? lyricsOnCover.backdrop : playerColors.colors.roles.surface}
        active
        className="h-full w-full"
      />
    </div>
  );

  if (!currentTrack) return null;

  return (
    <motion.div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={currentTrack.title}
      aria-hidden={!open}
      // While the dock is dragged or the player sinks, the pointer belongs to the dock.
      data-flow-player-surface="music"
      className={`absolute top-0 flex h-[calc(100vh-var(--app-titlebar-height))] w-screen flex-col overflow-hidden bg-[var(--player-ground)] outline-none ${open ? "" : "pointer-events-none"} ${chromeHidden ? "cursor-none [&_*]:!cursor-none" : ""}`}
      // Screen coordinates, the same in either direction: the card it sits in is placed by them too.
      style={{ ...playerColors.rootStyle, left: 0, x: offsetX, y: offsetY, opacity: groundOpacity }}
      {...(open ? drag : {})}
      // The cover is an image the browser would otherwise start dragging, taking the pointer away.
      onDragStart={(event) => event.preventDefault()}
    >
      <motion.div
        style={{ opacity: innerOpacity, y: innerRise }}
        className="relative flex min-h-0 flex-1 flex-col"
        onPointerMove={revealChrome}
        onPointerDown={revealChrome}
        onKeyDown={revealChrome}
      >
        <ChromeHideContext.Provider value={chromeHideValue}>
        <div data-sensory-decoration="true">
          <AmbientBackdrop
            imageSrc={accentSrc}
            style={playerColors.style}
            artworkPlacement={artworkPlacement}
            track={playerColors.style === "immersive" ? currentTrack : null}
            loopRunning={!fullBleedLyrics && entered}
            blurred={fullBleedLyrics && lyricsBackground === "player"}
          />
          {fullBleedLyrics && lyricsBackground !== "player" && (
            <LyricsCoverBackground cover={lyricsCover} moving={lyricsBackground === "moving"} />
          )}
        </div>

        {/* TOP BAR — in-flow so wrapped rows push content down with zero overlap. */}
        {/* The corner around the traffic lights moves the window; the rest of the row drags the sheet. */}
        {trafficLightsRoom > 0 && (
          <div data-tauri-drag-region style={{ width: trafficLightsRoom }} className="absolute left-0 top-0 z-50 h-14" />
        )}
        <div
          data-player-toolbar="true"
          data-toolbar-density={viewport.toolbarDensity}
          data-toolbar-wrap={viewport.toolbarWrap ? "true" : "false"}
          style={trafficLightsRoom ? { paddingLeft: trafficLightsRoom } : undefined}
          className={`relative z-40 w-full shrink-0 transition-opacity duration-300 ${chromeHidden ? "pointer-events-none opacity-0" : "opacity-100"} ${viewport.toolbarPaddingClass} ${
            viewport.toolbarWrap
              ? "flex flex-wrap items-center justify-between gap-x-2 gap-y-2"
              : "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3"
          }`}
        >
          <PlayerButtonGroup density={viewport.toolbarDensity} className="shrink-0 justify-self-start">
            <GroupItem id="collapse">
              <HapticButton onClick={closeOverlay} aria-label={getString("music_collapse")} className={GROUP_BUTTON}>
                <ChevronDown className={viewport.toolbarDensity === "tight" ? "h-5 w-5" : "h-6 w-6"} />
              </HapticButton>
            </GroupItem>
          </PlayerButtonGroup>

          {/* The "Playing from" pill no longer sits top-center (Defect G:
              it covered the middle of the video frame). It lives with the
              bottom control chrome in NowPlayingColumn now, alongside the
              track title, and hides with the rest of the chrome. */}
          {!viewport.toolbarWrap ? <span /> : null}

          <PlayerButtonGroup
            density={viewport.toolbarDensity}
            wrap={viewport.toolbarWrap}
            className={`relative ${viewport.toolbarWrap ? "min-w-0 flex-1 justify-end" : "justify-self-end"}`}
          >
            {isLyrics && (
              <GroupItem id="lyrics-actions">
                <LyricsActionsMenu track={currentTrack} className={GROUP_BUTTON} />
              </GroupItem>
            )}
            {wide && lyricsExpanded && (
              <GroupItem id="back-to-pane">
                <HapticButton
                  onClick={() => setLyricsExpanded(false)}
                  aria-label={getString("music_lyrics_back_to_pane")}
                  title={getString("music_lyrics_back_to_pane")}
                 
                  className={GROUP_BUTTON}
                >
                  <Minimize2 className="h-5 w-5" />
                </HapticButton>
              </GroupItem>
            )}

            <GroupItem id="queue">
              <HapticButton
                onClick={onQueueButton}
                aria-label={getString("music_queue")}
                aria-pressed={queueShown}
               
                className={queueShown ? GROUP_BUTTON_ACTIVE : GROUP_BUTTON}
              >
                <ListMusic className="h-5 w-5" />
              </HapticButton>
            </GroupItem>

            <GroupItem id="lyrics">
              <HapticButton
                onClick={onLyricsButton}
                aria-label={getString("music_lyrics")}
                aria-pressed={lyricsShown}
               
                className={lyricsShown ? GROUP_BUTTON_ACTIVE : GROUP_BUTTON}
              >
                <Mic2 className="h-5 w-5" />
              </HapticButton>
            </GroupItem>

            <GroupItem id="volume">
              <div className="flex items-center gap-1.5">
                <HapticButton
                  ref={(el) => {
                    volumeTriggerRef.current = el;
                    return volumeWheelRef(el);
                  }}
                  onClick={() => setVolumeOpen((v) => !v)}
                  aria-label={getString("music_volume")}
                  aria-pressed={volumeOpen}
                 
                  className={volumeOpen ? GROUP_BUTTON_ACTIVE : GROUP_BUTTON}
                >
                  {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                </HapticButton>
                <AudioOutputDisplay variant="compact" tone="dark" refreshTrigger={isPlaying} className="hidden md:inline-flex" />
              </div>
            </GroupItem>

            <MusicPresentationControls />
            <RelatedSongsToggle surface="music" />
            <VisualizerToggle surface="music" />

            <GroupItem id="play-on">
              <PlayOnButton className={GROUP_BUTTON} iconSize={20} />
              <CastButton className={GROUP_BUTTON} iconSize={20} />
            </GroupItem>

            <GroupItem id="sleep-timer">
              <MusicSleepTimerButton />
            </GroupItem>

            <GroupItem id="equalizer">
              <HapticButton
                ref={(el) => { eqTriggerRef.current = el; }}
                onClick={() => setEqOpen((v) => !v)}
                aria-label={getString("music_equalizer")}
                aria-pressed={eqOpen}
               
                className={eqOpen || eqEnabled ? GROUP_BUTTON_ACTIVE : GROUP_BUTTON}
              >
                <SlidersHorizontal className="h-5 w-5" />
              </HapticButton>
            </GroupItem>

            <GroupItem id="audio-only">
              <HapticButton
                data-audio-only-toggle="true"
                onClick={toggleAudioOnly}
                aria-label={getString("audio_only_mode")}
                aria-pressed={audioOnly}
                title={getString("audio_only_mode_desc")}
                className={audioOnly ? GROUP_BUTTON_ACTIVE : GROUP_BUTTON}
              >
                <Headphones className="h-5 w-5" />
              </HapticButton>
            </GroupItem>

            <GroupItem id="clear-player">
              <HapticButton
                data-clear-player="true"
                onClick={clearPlayer}
                aria-label={getString("player_clear")}
                title={getString("player_clear_desc")}
                className={GROUP_BUTTON}
              >
                <X className="h-5 w-5" />
              </HapticButton>
            </GroupItem>

            {/* Volume & EQ popovers anchor to the toolbar's end edge and clamp inside the viewport so wrapped buttons never clip off-screen. */}
            <div className="absolute end-0 top-full z-50 mt-2 flex max-w-[calc(100vw-1.5rem)] flex-col items-end gap-2">
              {volumeFeedback && !volumeOpen && (
                <VolumeFeedbackPill feedback={volumeFeedback} tone="surface" className="z-50" />
              )}
              <VolumePopover open={volumeOpen} onClose={() => setVolumeOpen(false)} triggerRef={volumeTriggerRef} />
              <EqPanel open={eqOpen} onClose={() => setEqOpen(false)} placement="bottom" triggerRef={eqTriggerRef} />
            </div>
          </PlayerButtonGroup>
        </div>

        {/* Playback failure banner — in-flow below the top bar so it never overlaps toolbar or content. */}
        {musicError.errorInfo && (
          <div className="relative z-30 mx-auto w-full max-w-xl shrink-0 px-4 pt-1">
            <div data-sheet-drag-ignore>
              <PlayerErrorState
                variant="compact"
                error={musicError.errorInfo}
                onRetry={musicError.onRetry}
                onCopyLogs={musicError.onCopyLogs}
                onOpenInBrowser={musicError.onOpenInBrowser}
              />
            </div>
          </div>
        )}

        {/* MAIN */}
        {fullBleedLyrics ? (
          <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="relative min-h-0 flex-1 overflow-hidden">
              {lyricsView("full", "absolute inset-0 z-10")}
            </div>
            <div
              // Over the cover's colours, the controls' scrim fades from the cover's own backdrop.
              style={lyricsOnCover ? ({ "--player-ground": rgbCss(lyricsOnCover.backdrop) } as CSSProperties) : undefined}
              data-player-controls-reserved="true"
              className={`relative z-20 flex shrink-0 flex-col items-center bg-linear-to-t from-[color-mix(in_srgb,var(--player-ground)_90%,transparent)] via-[color-mix(in_srgb,var(--player-ground)_50%,transparent)] to-transparent ${
                viewport.compactLyricsControls ? "gap-2 px-3 pb-3 pt-4" : "gap-4 px-6 pb-8 pt-8"
              }`}
            >
              <div className="w-full max-w-2xl">
                <MusicScrubber size="lg" showTimes stackedTimes={viewport.compactLyricsControls} countdown expressive />
              </div>
              <div className="flex w-full max-w-2xl flex-wrap items-center justify-center gap-3">
                <PlayerTransport size={viewport.compactLyricsControls ? "sm" : "md"} withModes={false} />
                <MusicStreamQualitySeal variant="compact" />
              </div>
            </div>
          </div>
        ) : (
          <motion.div
            layout
            transition={LAYOUT_SPRING}
            data-player-queue-layout={viewport.queueLayout}
            className={`relative z-10 flex min-h-0 flex-1 items-stretch justify-center ${viewport.mainPaddingClass} ${
              !wide && isQueue && viewport.queueLayout === "stacked" ? "flex-col-reverse" : ""
            }`}
          >
            <div
              className={`flex min-h-0 min-w-0 justify-center ${
                showPane
                  ? "flex-1"
                  : !wide && isQueue
                    ? viewport.queueLayout === "stacked"
                      ? "w-full shrink-0"
                      : "w-1/2"
                    : videoMode ? VIDEO_COLUMN_CLASS : "w-full max-w-2xl"
              }`}
            >
              <NowPlayingColumn
                track={currentTrack}
                compact={!wide && isQueue && viewport.queueLayout === "split"}
                stackedWithQueue={!wide && isQueue && viewport.queueLayout === "stacked"}
                artworkHidden={playerColors.style === "immersive"}
                onOpenEqualizer={() => setEqOpen(true)}
              />
            </div>

            {wide ? (
              <AnimatePresence mode="popLayout">
                {showPane && (
                  <motion.div
                    key="side-pane"
                    data-sheet-drag-ignore
                    initial={{ opacity: 0, x: 48 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 48 }}
                    transition={LAYOUT_SPRING}
                    className="flex min-h-0 w-[min(460px,40%)] shrink-0"
                  >
                    <PlayerSidePane
                      tab={sideTab}
                      onTabChange={(tab) => setViewState(tab === "lyrics" ? "lyrics" : "queue")}
                      onExpandLyrics={() => setLyricsExpanded(true)}
                      onHide={hidePane}
                      surfaceStyle={paneSurface}
                      background={
                        sideTab === "lyrics" && lyricsBackground !== "player" ? (
                          <LyricsCoverBackground cover={lyricsCover} moving={lyricsBackground === "moving"} />
                        ) : null
                      }
                    >
                      {sideTab === "lyrics" ? lyricsView("pane", "absolute inset-0") : <MusicQueuePane />}
                    </PlayerSidePane>
                  </motion.div>
                )}
              </AnimatePresence>
            ) : (
              <AnimatePresence mode="popLayout">
                {isQueue && (
                  <motion.div
                    key="queue-pane"
                    data-sheet-drag-ignore
                    initial={{ opacity: 0, x: viewport.queueLayout === "stacked" ? 0 : 48, y: viewport.queueLayout === "stacked" ? 24 : 0 }}
                    animate={{ opacity: 1, x: 0, y: 0 }}
                    exit={{ opacity: 0, x: viewport.queueLayout === "stacked" ? 0 : 48, y: viewport.queueLayout === "stacked" ? 24 : 0 }}
                    transition={LAYOUT_SPRING}
                    style={paneSurface}
                    className={`flex min-h-0 flex-col rounded-2xl surface-panel transition-colors duration-500 ease-out ${
                      viewport.queueLayout === "stacked" ? "w-full flex-1 p-3" : "w-1/2 p-4"
                    }`}
                  >
                    <MusicQueuePane />
                  </motion.div>
                )}
              </AnimatePresence>
            )}
          </motion.div>
        )}
        <VisualizerDockStrip placement="full-player" surface="music" />
        </ChromeHideContext.Provider>
      </motion.div>
    </motion.div>
  );
}
