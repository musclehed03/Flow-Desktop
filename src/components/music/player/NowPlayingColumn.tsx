import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { Heart, MoreHorizontal } from "lucide-react";

import { getString } from "../../../lib/i18n/index";
import { SETTINGS } from "../../../lib/settings/schema";
import { useAudioOnlyMode } from "../../../lib/player/audioOnlyMode";
import { useChromeHide } from "../../../lib/player/chromeHideContext";
import { useBoolPref } from "../../../lib/usePreference";
import { useElementSize } from "../../../lib/useElementSize";
import { useLikesStore } from "../../../store/useLikesStore";
import { useMusicPlayerStore } from "../../../store/useMusicPlayerStore";
import { useCastStore } from "../../../store/useCastStore";
import { isLocalMediaId } from "../../../lib/localMediaId";
import { toggleSongLikeWithToast } from "../../../lib/songLikeToast";
import { computeNowPlayingLayout } from "../../../lib/music/playerLayout";
import type { SongItem } from "../../../types/music";
import { HapticButton } from "../HapticButton";
import { AudioSourceBadge } from "../AudioSourceBadge";
import { MusicStreamQualitySeal } from "../StreamQualitySeal";
import { ArtistLinks } from "../ArtistLinks";
import { MusicArtwork } from "../MusicArtwork";
import { VisualizerArtwork } from "../../visualizer/Visualizers";
import { MusicCardMenu, useMusicContextMenu } from "../MusicCardMenu";
import { MusicScrubber } from "../MusicScrubber";
import { useNowPlayingMenuActions } from "../useNowPlayingMenuActions";
import { AnimatedArtworkLoop } from "./AnimatedArtworkLoop";
import { HiddenArtworkPlate } from "./HiddenArtworkPlate";
import { OfficialVideoStage } from "./OfficialVideoStage";
import { OfficialVideoToggle } from "./OfficialVideoToggle";
import { PlayerTransport } from "./PlayerTransport";

const META_BTN_BASE =
  "grid place-items-center rounded-full text-chrome-neutral-300 transition-colors duration-200 ease-out hover:bg-surface-container-high hover:text-chrome-neutral-100";

export const LAYOUT_SPRING = { type: "spring" as const, stiffness: 320, damping: 36, mass: 0.9 };

interface NowPlayingColumnProps {
  track: SongItem;
  /** A narrower column next to the queue, with a smaller title. */
  compact: boolean;
  /** Controls-only footer when stacked below the queue pane on narrow viewports. */
  stackedWithQueue?: boolean;
  /** Immersive draws the cover full-bleed behind the player, so the card keeps its place but not its picture. */
  artworkHidden: boolean;
  onOpenEqualizer: () => void;
}

/**
 * The song itself: artwork, title and artist, like and menu, seek bar and
 * transport. The artwork shrinks with available height and collapses before
 * ever pushing the seek bar or transport out of view.
 */
export function NowPlayingColumn({
  track,
  compact,
  stackedWithQueue = false,
  artworkHidden,
  onOpenEqualizer,
}: NowPlayingColumnProps) {
  const columnRef = useRef<HTMLDivElement>(null);
  const { width, height } = useElementSize(columnRef);
  const layout = computeNowPlayingLayout(width, height, { compact, stackedWithQueue });
  const { density, artSize, showArtwork, transportSize, scrubberStackedTimes, showSecondaryBadges, showOfficialVideoSlot, videoStageWidth } = layout;
  const metaBtn = `${META_BTN_BASE} ${density === "tight" ? "h-9 w-9" : "h-11 w-11"}`;
  const titleClass =
    density === "tight"
      ? "text-lg"
      : density === "compact"
        ? "text-2xl"
        : "text-3xl lg:text-5xl";
  const artistClass =
    density === "tight"
      ? "mt-0.5 line-clamp-1 max-w-full text-start text-sm text-chrome-neutral-300"
      : density === "compact"
        ? "mt-1 line-clamp-1 max-w-full text-start text-base text-chrome-neutral-300"
        : "mt-2 line-clamp-1 max-w-full text-start text-base text-chrome-neutral-300 lg:text-lg";
  const videoSlotClass =
    density === "tight"
      ? "mt-1.5 flex min-h-8 w-full max-w-2xl shrink-0 items-center justify-center"
      : density === "compact"
        ? "mt-2.5 flex min-h-8 w-full max-w-2xl shrink-0 items-center justify-center"
        : "mt-4 flex min-h-9 w-full max-w-2xl shrink-0 items-center justify-center";
  const detailsClass =
    stackedWithQueue
      ? "mt-0 flex w-full max-w-2xl shrink-0 flex-col gap-2"
      : density === "tight"
        ? "mt-2 flex w-full max-w-2xl shrink-0 flex-col gap-2"
        : density === "compact"
          ? "mt-3 flex w-full max-w-2xl shrink-0 flex-col gap-3"
          : "mt-4 flex w-full max-w-2xl shrink-0 flex-col gap-5";

  const [hideArtwork] = useBoolPref(SETTINGS.MUSIC_HIDE_ARTWORK);
  const [audioOnly] = useAudioOnlyMode();
  const loading = useMusicPlayerStore((s) => s.isBuffering || s.loadingStreamId !== null);
  const videoMode = useMusicPlayerStore((s) => s.videoMode);
  const officialVideoId = useMusicPlayerStore((s) => s.officialVideoId);
  // While this session is casting, the TV owns the picture: mounting the
  // local stage would decode and play the same video here (double sound).
  const castingThisPlayer = useCastStore(
    (s) => s.connectionState === "connected" && s.canonicalKind === "music",
  );
  const castDeviceName = useCastStore((s) => s.activeDevice?.name ?? null);
  const closeOverlay = useMusicPlayerStore((s) => s.closeOverlay);
  const likedItems = useLikesStore((s) => s.items);
  const likesLoaded = useLikesStore((s) => s.loaded);
  const loadLikes = useLikesStore((s) => s.load);
  const menu = useMusicContextMenu(true);
  const menuActions = useNowPlayingMenuActions(track, { onNavigate: closeOverlay, onOpenEqualizer });

  const videoId = track.videoId ?? track.id;
  const liked = likedItems.some((item) => item.kind === "music" && item.id === videoId);
  // Fullscreen-video chrome (Defects F+G): the shared idle-hide owned by
  // FullLayer — this column's control region fades with everything else.
  const chromeHide = useChromeHide();
  const queueSource = useMusicPlayerStore((s) => s.queueSource);

  useEffect(() => {
    if (!likesLoaded) void loadLikes();
  }, [likesLoaded, loadLikes]);

  const handleLike = () => toggleSongLikeWithToast(track, liked);

  return (
    <motion.div
      ref={columnRef}
      layout
      transition={LAYOUT_SPRING}
      data-player-density={density}
      data-art-visible={showArtwork ? "true" : "false"}
      data-art-size={artSize}
      className="flex h-full min-h-0 w-full min-w-0 flex-col items-center justify-center overflow-hidden"
    >
      {showArtwork && (
        <VisualizerArtwork size={artSize}>
          <motion.div
            layout
            transition={LAYOUT_SPRING}
            className={`relative shrink-0 overflow-hidden rounded-2xl ${videoMode ? "aspect-video w-full max-w-5xl" : "aspect-square"} ${artworkHidden && !videoMode ? "invisible" : ""}`}
            style={videoMode ? (videoStageWidth > 0 ? { width: videoStageWidth } : undefined) : { width: artSize, height: artSize }}
          >
            {!audioOnly && videoMode && officialVideoId && castingThisPlayer ? (
              <div
                data-cast-stage="true"
                className="relative grid aspect-video w-full place-items-center overflow-hidden bg-black"
              >
                {track.thumbnail && (
                  <img src={track.thumbnail} alt="" className="absolute inset-0 h-full w-full object-cover opacity-40" />
                )}
                <p className="relative px-4 text-center text-sm text-chrome-neutral-100">
                  {castDeviceName ? `Playing on ${castDeviceName}` : "Playing on TV"}
                </p>
              </div>
            ) : !audioOnly && videoMode && officialVideoId ? (
              <OfficialVideoStage videoId={officialVideoId} poster={track.thumbnail} title={track.title} />
            ) : hideArtwork ? (
              <HiddenArtworkPlate track={track} />
            ) : (
              <>
                <MusicArtwork
                  src={track.thumbnail}
                  alt={track.title}
                  loading={loading}
                  iconClassName={artSize < 120 ? "h-8 w-8" : "h-16 w-16"}
                  className="h-full w-full rounded-2xl"
                />
                {!audioOnly && !artworkHidden && <AnimatedArtworkLoop track={track} />}
              </>
            )}
          </motion.div>
        </VisualizerArtwork>
      )}

      {/* Reserved slot below the artwork so the Official Video pill never covers album art or shifts layout. */}
      {showOfficialVideoSlot && !audioOnly && (
        <div
          data-official-video-slot="true"
          className={`${videoSlotClass} transition-opacity duration-300 ${chromeHide.hidden ? "pointer-events-none opacity-0" : "opacity-100"}`}
        >
          <OfficialVideoToggle track={track} />
        </div>
      )}

      {/* Reserved controls region: always stays shrink-0 so transport and seek never clip or overlap. */}
      <motion.div
        layout="position"
        transition={LAYOUT_SPRING}
        data-player-controls-reserved="true"
        className={`${detailsClass} transition-opacity duration-300 ${chromeHide.hidden ? "pointer-events-none opacity-0" : "opacity-100"}`}
      >
        {/* The "Playing from" pill lives here now (Defect G): with the
            bottom control chrome, left-aligned alongside the title —
            never top-center over the video frame — and it hides with
            the chrome in fullscreen. */}
        {queueSource && (
          <p className="line-clamp-1 max-w-full self-start truncate rounded-full bg-[var(--player-tonal)] px-3.5 py-1.5 text-sm text-[color-mix(in_srgb,var(--player-ink)_72%,transparent)]">
            {getString("playing_from")} <span className="font-medium text-[var(--player-ink)]">{queueSource}</span>
          </p>
        )}
        <div ref={menu.cardRef} onContextMenu={menu.openMenuFromContext} className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 dir="auto"
              title={track.title}
              className={`line-clamp-1 select-text font-bold tracking-tight text-chrome-neutral-100 ${titleClass}`}
            >
              {track.title}
            </h1>
            <ArtistLinks
              artists={track.artists}
              onNavigate={closeOverlay}
              className={artistClass}
            />
            {showSecondaryBadges && (
              <div className="flex flex-wrap items-center gap-2">
                <MusicStreamQualitySeal variant="legible" className={density === "tight" ? "mt-1" : "mt-2"} />
                <AudioSourceBadge />
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!isLocalMediaId(videoId) && (
              <HapticButton
                onClick={() => void handleLike()}
                aria-label={getString("music_like")}
                aria-pressed={liked}
                className={liked ? `${metaBtn} text-[var(--color-primary)]` : metaBtn}
              >
                <Heart className="h-5 w-5" fill={liked ? "currentColor" : "none"} />
              </HapticButton>
            )}
            <HapticButton onClick={menu.openMenuFromDots} aria-label={getString("music_more_actions")} className={metaBtn}>
              <MoreHorizontal className="h-5 w-5" />
            </HapticButton>
          </div>
          <MusicCardMenu actions={menuActions} anchor={menu.anchor} onClose={menu.closeMenu} show={menu.showMenu} />
        </div>

        <MusicScrubber size="lg" showTimes stackedTimes={scrubberStackedTimes} countdown expressive suspended={chromeHide.hidden} />
        <PlayerTransport size={transportSize} />
      </motion.div>
    </motion.div>
  );
}
