/**
 * The bridge between the canonical player stores and the cast session.
 *
 * The cast store imports the music/video stores (it snapshots and drives
 * them), so they cannot import it back. Instead the cast store registers its
 * transport here at module init, and the player stores delegate through this
 * bridge while a cast session is connected: a play action in any store then
 * drives the receiver instead of starting a local engine. While casting, the
 * cast session is an output of the one player — not a separate player with a
 * frozen copy of the queue.
 */

import type { CastMediaKind } from "./cast/metadata";

export interface CastTransport {
  /** True while a cast session is connected (or connecting) to a device. */
  isConnected: () => boolean;
  /** The kind of media the live session carries, or null when idle. */
  mediaKind: () => CastMediaKind | null;
  /** Which canonical store owns the queue for the live session. */
  canonicalKind: () => "music" | "video" | null;
  /** The live session's current queue item id, or null when idle. */
  currentItemId: () => string | null;
  /** Load the canonical store's current queue item at `index` on the receiver. */
  loadIndex: (index: number, startTimeSeconds?: number) => Promise<void>;
  /** Reload the current item from the start (repeat-one on the receiver). */
  reloadCurrent: () => Promise<void>;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  seek: (positionSeconds: number) => Promise<void>;
  setVolume: (level: number) => Promise<void>;
  toggleMute: () => Promise<void>;
  /** Switch the live session between audio and video for the current song
   *  (the song/video toggle while casting). */
  setMediaKind: (kind: CastMediaKind) => Promise<void>;
  /** End the session without handing playback back (the player was dismissed). */
  stopAndClear: () => Promise<void>;
}

let transport: CastTransport | null = null;

/** Called once by the cast store at module init. */
export function registerCastTransport(next: CastTransport | null): void {
  transport = next;
}

export function castTransport(): CastTransport | null {
  return transport;
}

/** True when a cast session is live and owns the given canonical surface. */
export function castOwns(kind: "music" | "video"): boolean {
  if (!transport || !transport.isConnected()) return false;
  return transport.canonicalKind() === kind;
}

/** True while any cast session is connected (or connecting). */
export function castIsConnected(): boolean {
  return Boolean(transport?.isConnected());
}

/** The live session's current queue item id, or null when idle. */
export function castCurrentItemId(): string | null {
  if (!transport || !transport.isConnected()) return null;
  return transport.currentItemId();
}

/**
 * True when the live cast session carries the given video, so the video
 * surface's transport for it must drive the receiver instead of the local
 * element. Two ways a video is the cast's: the video store is the session's
 * canonical store (any video it loads joins the session), or the session's
 * current item IS this video — a music-canonical cast presenting the song's
 * official video, where the Watch surface shows that same video in the other
 * store. Keying only on the canonical kind left the second case ungated:
 * pressing play on the Watch page started a second, local playback of the
 * very video sitting paused on the TV (founder session 2026-12-31).
 */
export function castRoutesVideo(videoId: string | null | undefined): boolean {
  if (!transport || !transport.isConnected() || !videoId) return false;
  return transport.canonicalKind() === "video" || transport.currentItemId() === videoId;
}
