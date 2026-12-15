
export function formatTime(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = s.toString().padStart(2, "0");
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}

export function artistsText(artists?: { name: string }[] | null): string {
  if (!artists?.length) return "";
  return artists.map((a) => a.name).filter(Boolean).join(", ");
}

export interface TrackTooltipParts {
  number?: number | null;
  title: string;
  explicit?: boolean;
  explicitLabel?: string;
  artist?: string | null;
}

/**
 * Formats a track row's tooltip/accessible label with explicit separators so
 * number, title, explicit marker, and artist never run together.
 */
export function formatTrackTooltip({
  number,
  title,
  explicit = false,
  explicitLabel = "Explicit",
  artist,
}: TrackTooltipParts): string {
  const cleanTitle = title.trim();
  const cleanArtist = artist?.trim() ?? "";
  const cleanExplicit = explicitLabel.trim();
  const parts: string[] = [];
  if (number != null && Number.isFinite(number) && number > 0) {
    parts.push(cleanTitle ? `${Math.floor(number)}. ${cleanTitle}` : `${Math.floor(number)}.`);
  } else if (cleanTitle) {
    parts.push(cleanTitle);
  }
  if (explicit && cleanExplicit) {
    parts.push(cleanExplicit);
  }
  if (cleanArtist) {
    parts.push(cleanArtist);
  }
  return parts.join(" · ");
}
