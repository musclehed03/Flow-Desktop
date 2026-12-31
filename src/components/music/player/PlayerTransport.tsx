import { Loader2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from "lucide-react";

import { getString } from "../../../lib/i18n/index";
import { useBoolPref } from "../../../lib/usePreference";
import { SETTINGS } from "../../../lib/settings/schema";
import { useMusicPlayerStore } from "../../../store/useMusicPlayerStore";
import { HapticButton } from "../HapticButton";
import { SplitTransport } from "./SplitTransport";
import { upcomingIndex } from "../../../lib/musicQueueOrder";

const SIDE_BASE = "grid shrink-0 place-items-center rounded-full transition-colors duration-200 ease-out";
const SIDE_SIZE = {
  lg: "h-11 w-11",
  md: "h-10 w-10",
  sm: "h-9 w-9",
} as const;
const SIDE_IDLE = "text-chrome-neutral-300 hover:bg-surface-container-high hover:text-chrome-neutral-100";
/** A switched-on toggle fills with the control container, as Android's action row does. */
const SIDE_ACTIVE = "bg-[var(--player-primary-container)] text-[var(--player-on-primary-container)]";

const SIZES = {
  lg: { skip: "h-12 w-12", skipIcon: "h-7 w-7", play: "h-16 w-16", playIcon: "h-7 w-7", gap: "gap-6" },
  md: { skip: "h-11 w-11", skipIcon: "h-6 w-6", play: "h-14 w-14", playIcon: "h-6 w-6", gap: "gap-5" },
  sm: { skip: "h-9 w-9", skipIcon: "h-5 w-5", play: "h-11 w-11", playIcon: "h-5 w-5", gap: "gap-3" },
} as const;

/** Whether the transport draws as Android's split button; on by default. */
export function useSplitTransport(): boolean {
  return useBoolPref(SETTINGS.MUSIC_SPLIT_TRANSPORT)[0];
}

interface TransportButtonsProps {
  size: keyof typeof SIZES;
  playing: boolean;
  loading?: boolean;
  onPrevious: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  /** What Next plays, named on hover. */
  nextTitle?: string | null;
  /** Previous and Next as the sides of a split button around Play/pause. */
  split?: boolean;
}

/** Previous, play/pause and next, for whichever player they drive. */
export function TransportButtons(props: TransportButtonsProps) {
  if (props.split) return <SplitTransport {...props} />;
  const { size, playing, loading, onPrevious, onTogglePlay, onNext, nextTitle } = props;
  const sizes = SIZES[size];
  const skipClass = `grid ${sizes.skip} place-items-center rounded-full text-chrome-neutral-100 transition-transform duration-200 ease-out hover:scale-110`;
  // Media controls run left to right in every language, as the timeline above them does.
  return (
    <div dir="ltr" className={`flex items-center ${sizes.gap}`}>
      <HapticButton onClick={onPrevious} aria-label={getString("music_previous")} className={skipClass}>
        <SkipBack className={sizes.skipIcon} fill="currentColor" />
      </HapticButton>
      <HapticButton
        onClick={onTogglePlay}
        aria-label={getString(playing ? "music_pause" : "music_play")}
        className={`grid ${sizes.play} place-items-center rounded-full bg-[var(--color-primary)] text-[var(--color-on-primary)] transition-transform duration-200 ease-out hover:scale-105`}
      >
        {loading ? (
          <Loader2 className={`${sizes.playIcon} animate-spin`} />
        ) : playing ? (
          <Pause className={sizes.playIcon} fill="currentColor" />
        ) : (
          <Play className={`${sizes.playIcon} translate-x-px`} fill="currentColor" />
        )}
      </HapticButton>
      <HapticButton
        onClick={onNext}
        aria-label={getString("music_next")}
        title={nextTitle ? `${getString("music_up_next")}: ${nextTitle}` : undefined}
        className={skipClass}
      >
        <SkipForward className={sizes.skipIcon} fill="currentColor" />
      </HapticButton>
    </div>
  );
}

interface PlayerTransportProps {
  size?: "lg" | "md" | "sm";
  /** Shuffle and repeat at the ends of the row. */
  withModes?: boolean;
  /** Spread the row across the full stage width (slid video layout) instead of a center cluster. */
  spread?: boolean;
}

/** Previous, play/pause and next for the full player, with shuffle and repeat when asked. */
export function PlayerTransport({ size = "lg", withModes = true, spread = false }: PlayerTransportProps) {
  const isPlaying = useMusicPlayerStore((s) => s.isPlaying);
  const loading = useMusicPlayerStore((s) => s.isBuffering || s.loadingStreamId !== null);
  const isShuffle = useMusicPlayerStore((s) => s.isShuffle);
  const repeatMode = useMusicPlayerStore((s) => s.repeatMode);
  const togglePlay = useMusicPlayerStore((s) => s.togglePlay);
  const next = useMusicPlayerStore((s) => s.next);
  const previous = useMusicPlayerStore((s) => s.previous);
  const toggleShuffle = useMusicPlayerStore((s) => s.toggleShuffle);
  const cycleRepeat = useMusicPlayerStore((s) => s.cycleRepeat);
  // Hovering Next names the song it will play, in place of Android's press-and-hold preview.
  const nextTitle = useMusicPlayerStore((s) => s.queue[upcomingIndex(s)]?.title ?? null);
  const split = useSplitTransport();
  const center = (
    <TransportButtons
      split={split}
      size={size}
      playing={isPlaying}
      loading={loading}
      onPrevious={previous}
      onTogglePlay={togglePlay}
      onNext={next}
      nextTitle={nextTitle}
    />
  );

  if (!withModes) return center;

  const sideClass = (active: boolean) => `${SIDE_BASE} ${SIDE_SIZE[size]} ${active ? SIDE_ACTIVE : SIDE_IDLE}`;
  const sideIconClass = size === "sm" ? "h-4 w-4" : "h-5 w-5";
  const rowGap = size === "sm" ? "gap-2" : size === "md" ? "gap-3" : "gap-4";

  return (
    <div
      dir="ltr"
      data-player-transport-size={size}
      data-player-transport-spread={spread ? "true" : undefined}
      className={`flex w-full min-w-0 shrink-0 items-center ${spread || !split ? `justify-between ${rowGap}` : `justify-center ${rowGap}`}`}
    >
      <HapticButton
        onClick={toggleShuffle}
        aria-label={getString("music_shuffle")}
        aria-pressed={isShuffle}
        className={sideClass(isShuffle)}
      >
        <Shuffle className={sideIconClass} />
      </HapticButton>
      {center}
      <HapticButton
        onClick={cycleRepeat}
        aria-label={repeatMode === "one" ? getString("music_repeat_one") : getString("music_repeat")}
        aria-pressed={repeatMode !== "none"}
        className={sideClass(repeatMode !== "none")}
      >
        {repeatMode === "one" ? <Repeat1 className={sideIconClass} /> : <Repeat className={sideIconClass} />}
      </HapticButton>
    </div>
  );
}
