/**
 * Bounds how often the official-video stage may fail and be automatically
 * re-entered for one track (Defect J). The stage's failure path exits video
 * mode; the resolution that is already on file then re-enters it
 * automatically — with a persistently failing stream that cycle is
 * unbounded work (resolve, mount, decode attempt, fail, repeat) and can
 * peg the web process on low-power hardware. After
 * OFFICIAL_VIDEO_MAX_AUTO_FAILURES failures inside the window, automatic
 * entry stops for that track until the window passes or the user asks for
 * the video again by hand (which forgives the record).
 */
export const OFFICIAL_VIDEO_MAX_AUTO_FAILURES = 2;
export const OFFICIAL_VIDEO_FAILURE_WINDOW_MS = 60_000;

interface TrackRecord {
  failures: number;
  lastFailureAt: number;
}

export class OfficialVideoFailureLedger {
  private readonly tracks = new Map<string, TrackRecord>();

  /** Count one failed presentation attempt for the track. */
  recordFailure(videoId: string, now: number): void {
    const record = this.tracks.get(videoId);
    if (!record || now - record.lastFailureAt > OFFICIAL_VIDEO_FAILURE_WINDOW_MS) {
      this.tracks.set(videoId, { failures: 1, lastFailureAt: now });
      return;
    }
    record.failures += 1;
    record.lastFailureAt = now;
  }

  /** Whether automatic entry may still be attempted for the track. */
  autoEnterAllowed(videoId: string, now: number): boolean {
    const record = this.tracks.get(videoId);
    if (!record) return true;
    if (now - record.lastFailureAt > OFFICIAL_VIDEO_FAILURE_WINDOW_MS) {
      this.tracks.delete(videoId);
      return true;
    }
    return record.failures < OFFICIAL_VIDEO_MAX_AUTO_FAILURES;
  }

  /** The user asked for the video by hand: start the count over. */
  forgive(videoId: string): void {
    this.tracks.delete(videoId);
  }
}

export const officialVideoFailureLedger = new OfficialVideoFailureLedger();
