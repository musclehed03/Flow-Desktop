import { musicAudioEngine } from "../../lib/audio/musicAudioEngine";
import { getOfficialVideoCurrentTime } from "../../lib/officialVideoPlayback";
import { SETTINGS } from "../../lib/settings/schema";
import { useNumberPref, usePreference } from "../../lib/usePreference";
import { useTrackpadGesturesEnabled } from "../../lib/gestures/trackpadGestures";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";
import { MediaScrubber } from "../ui/MediaScrubber";

interface MusicScrubberProps {
  size?: "sm" | "lg";
  variant?: "bar" | "edge";
  showTimes?: boolean;
  stackedTimes?: boolean;
  countdown?: boolean;
  className?: string;
  expressive?: boolean;
  /** The bar is covered or chrome-hidden: suspend the wavy canvas's draws (Defect J). */
  suspended?: boolean;
}

export function MusicScrubber({
  size = "sm",
  variant = "bar",
  showTimes = false,
  stackedTimes = false,
  countdown = false,
  className = "",
  expressive = false,
  suspended = false,
}: MusicScrubberProps) {
  const progress = useMusicPlayerStore((s) => s.progress);
  const duration = useMusicPlayerStore((s) => s.duration);
  const seek = useMusicPlayerStore((s) => s.seek);
  const isPlaying = useMusicPlayerStore((s) => s.isPlaying);
  const [barStyle] = usePreference(SETTINGS.MUSIC_SEEK_BAR_STYLE);
  const [seekSeconds] = useNumberPref(SETTINGS.DOUBLE_TAP_SEEK_SECONDS, 10);
  const trackpadGestures = useTrackpadGesturesEnabled();

  return (
    <MediaScrubber
      progress={progress}
      duration={duration}
      onSeek={seek}
      size={size}
      variant={variant}
      showTimes={showTimes}
      stackedTimes={stackedTimes}
      countdown={countdown}
      className={className}
      expressive={expressive}
      squigglySuspended={suspended}
      barStyle={barStyle}
      // Only the full player's large bar follows the audio frame by frame; the
      // dock's edge line moves too little per second to need it.
      clock={size === "lg" ? readAudioClock : undefined}
      playing={isPlaying}
      wheelSeekSeconds={trackpadGestures ? seekSeconds : undefined}
    />
  );
}

const readAudioClock = () =>
  useMusicPlayerStore.getState().videoMode
    ? getOfficialVideoCurrentTime()
    : musicAudioEngine.getCurrentTime();
