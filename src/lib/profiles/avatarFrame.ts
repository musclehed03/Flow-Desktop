import { DEFAULT_PHOTO_FRAME, type PhotoFrame } from "../api/profiles";
import { readProfileKey, writeProfileKey } from "../storage/profileStorage";

/**
 * A profile's photo framing (fit/fill, zoom, focal point), kept with the
 * profile's other web-storage preferences so the editor reopens with the
 * framing she chose. The registry JSON itself is shared with Android and
 * stays untouched — framing is a desktop-editor concern, and the rendered
 * avatar it produces is what every surface shows.
 */
export const AVATAR_FRAME_KEY = "flow_avatar_frame";

export function clampPhotoFrame(frame: PhotoFrame): PhotoFrame {
  const sane = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback);
  return {
    fit: frame.fit === "fit" ? "fit" : "fill",
    zoom: Math.min(4, Math.max(0.2, sane(frame.zoom, 1))),
    x: Math.min(1, Math.max(0, sane(frame.x, 0.5))),
    y: Math.min(1, Math.max(0, sane(frame.y, 0.5))),
  };
}

export function parsePhotoFrame(raw: string | null): PhotoFrame {
  if (!raw) return { ...DEFAULT_PHOTO_FRAME };
  try {
    const parsed = JSON.parse(raw) as Partial<PhotoFrame>;
    return clampPhotoFrame({
      fit: parsed.fit === "fit" ? "fit" : "fill",
      zoom: typeof parsed.zoom === "number" ? parsed.zoom : 1,
      x: typeof parsed.x === "number" ? parsed.x : 0.5,
      y: typeof parsed.y === "number" ? parsed.y : 0.5,
    });
  } catch {
    return { ...DEFAULT_PHOTO_FRAME };
  }
}

export function photoFramesEqual(a: PhotoFrame, b: PhotoFrame): boolean {
  return a.fit === b.fit && a.zoom === b.zoom && a.x === b.x && a.y === b.y;
}

export function readPhotoFrame(profileId: string, isDefault: boolean): PhotoFrame {
  try {
    return parsePhotoFrame(readProfileKey(profileId, isDefault, AVATAR_FRAME_KEY));
  } catch {
    return { ...DEFAULT_PHOTO_FRAME };
  }
}

export function writePhotoFrame(profileId: string, isDefault: boolean, frame: PhotoFrame): void {
  try {
    writeProfileKey(profileId, isDefault, AVATAR_FRAME_KEY, JSON.stringify(clampPhotoFrame(frame)));
  } catch {
    // Storage full/blocked: the avatar itself is already saved by the backend;
    // only the editor's memory of the framing is lost.
  }
}
