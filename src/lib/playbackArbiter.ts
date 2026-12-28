/**
 * The one-player arbiter: every playback surface (music, video, titles, cast)
 * registers here, and every playback start claims playback through it. A claim
 * pauses every other surface that is sounding, so two players can never play
 * at once — no matter which entry point started playback. This replaces the
 * hand-written cross-pause patches individual call sites used to carry (and
 * the entry points nobody patched, which leaked simultaneous playback).
 *
 * Registration-based so the arbiter imports no store: each store registers
 * its own surface at module init, which keeps the import graph acyclic.
 */

export type PlaybackKind = "music" | "video" | "title" | "cast";

export interface PlaybackSurface {
  /** Stop this surface sounding. Must be safe to call when already silent. */
  pause: () => void;
  /** Whether this surface is currently producing (or about to produce) sound. */
  isPlaying: () => boolean;
}

const surfaces = new Map<PlaybackKind, PlaybackSurface>();
let activeKind: PlaybackKind | null = null;

/** Called once per store at module init. Re-registering replaces the surface. */
export function registerPlaybackSurface(kind: PlaybackKind, surface: PlaybackSurface): void {
  surfaces.set(kind, surface);
}

/**
 * Claim playback for `kind`: it becomes the one sounding surface and every
 * other registered surface that is playing is paused. Idempotent — claiming
 * the kind that already owns playback changes nothing.
 */
export function claimPlayback(kind: PlaybackKind): void {
  activeKind = kind;
  for (const [other, surface] of surfaces) {
    if (other === kind) continue;
    try {
      if (surface.isPlaying()) surface.pause();
    } catch {
      // A surface that fails to pause must not block the claim.
    }
  }
}

/** The surface that most recently claimed playback, or null before any claim. */
export function activePlaybackKind(): PlaybackKind | null {
  return activeKind;
}

/** Pause every registered surface that is sounding (sleep timer, app-level stop). */
export function pauseAllPlayback(): void {
  for (const surface of surfaces.values()) {
    try {
      if (surface.isPlaying()) surface.pause();
    } catch {
      // Keep pausing the rest.
    }
  }
  activeKind = null;
}

/** Test seam: forget all registrations and the active kind. */
export function resetPlaybackArbiter(): void {
  surfaces.clear();
  activeKind = null;
}
