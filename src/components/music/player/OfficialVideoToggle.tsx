import { useEffect, useState, type MouseEvent } from "react";
import { Clapperboard, Loader2, VideoOff } from "lucide-react";

import { getString } from "../../../lib/i18n/index";
import {
  officialVideoUnavailableReasonText,
  readCachedOfficialVideo,
  resolveOfficialVideo,
  type OfficialVideoResolution,
} from "../../../lib/officialVideo";
import { useAudioOnlyMode } from "../../../lib/player/audioOnlyMode";
import { useMusicPlayerStore } from "../../../store/useMusicPlayerStore";
import type { SongItem } from "../../../types/music";

interface OfficialVideoToggleProps {
  track: SongItem;
  className?: string;
}

const CHECKING_STATE: OfficialVideoResolution = {
  status: "checking",
  videoId: null,
  video: null,
  reason: null,
};

/**
 * Now Playing Official Music Video toggle pill.
 *
 * - Lit Deviant Pink pinstripe ONLY when a genuine Official MV is reliably detected.
 * - Solid filled Deviant Pink pill while Official Video is active in place.
 * - Gray outline + fast tooltip explaining why when unavailable (kept focusable via aria-disabled).
 * - Grayscale / achromatopsia: filled vs solid outline vs dashed outline + explicit text labels.
 */
export function OfficialVideoToggle({ track, className = "" }: OfficialVideoToggleProps) {
  const [audioOnly] = useAudioOnlyMode();
  const videoMode = useMusicPlayerStore((s) => s.videoMode);
  const setOfficialVideoResolution = useMusicPlayerStore((s) => s.setOfficialVideoResolution);
  const toggleOfficialVideo = useMusicPlayerStore((s) => s.toggleOfficialVideo);

  const trackId = track.videoId ?? track.id;
  const [resolution, setResolution] = useState<OfficialVideoResolution>(
    () => (audioOnly ? CHECKING_STATE : (readCachedOfficialVideo(track) ?? CHECKING_STATE)),
  );

  useEffect(() => {
    if (audioOnly) return;
    const sync = readCachedOfficialVideo(track);
    if (sync) {
      setResolution(sync);
      setOfficialVideoResolution(sync);
      return;
    }

    let cancelled = false;
    setResolution(CHECKING_STATE);
    setOfficialVideoResolution(CHECKING_STATE);

    void resolveOfficialVideo(track).then((resolved) => {
      if (cancelled) return;
      setResolution(resolved);
      setOfficialVideoResolution(resolved);
    });

    return () => {
      cancelled = true;
    };
  }, [audioOnly, track, trackId, setOfficialVideoResolution]);

  if (audioOnly) return null;

  const isAvailable = resolution.status === "available";
  const isChecking = resolution.status === "checking";
  const isActive = videoMode && isAvailable;
  const isInteractive = isAvailable || videoMode;

  const visualState = isActive
    ? "active"
    : isAvailable
      ? "available"
      : isChecking
        ? "checking"
        : "unavailable";

  const label = isActive
    ? getString("official_video_on_label")
    : isAvailable || isChecking
      ? getString("official_video_label")
      : getString("official_video_unavailable_label");

  const tooltip = isActive
    ? getString("official_video_tooltip_switch_to_audio")
    : isAvailable
      ? getString("official_video_tooltip_switch_to_video")
      : isChecking
        ? getString("official_video_tooltip_checking")
        : getString("official_video_tooltip_unavailable");

  const tooltipDetail = isActive
    ? getString("official_video_tooltip_switch_to_audio_detail")
    : isAvailable
      ? getString("official_video_tooltip_switch_to_video_detail")
      : isChecking
        ? getString("official_video_tooltip_checking_detail")
        : officialVideoUnavailableReasonText(resolution.reason);

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (!isInteractive) {
      event.preventDefault();
      return;
    }
    toggleOfficialVideo();
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-pressed={isActive}
      aria-disabled={isInteractive ? undefined : "true"}
      aria-label={`${label}. ${tooltipDetail}`}
      data-official-video-toggle="true"
      data-video-state={visualState}
      data-tooltip={tooltip}
      data-tooltip-detail={tooltipDetail}
      className={`official-video-pill inline-flex min-h-8 shrink-0 items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold tracking-wide select-none ${className}`.trim()}
    >
      {isChecking ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
      ) : visualState === "unavailable" ? (
        <VideoOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <Clapperboard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span className="leading-none">{label}</span>
    </button>
  );
}
