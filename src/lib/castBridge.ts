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
