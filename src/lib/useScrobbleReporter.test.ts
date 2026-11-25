import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAppSettingsStore } from "../store/useAppSettingsStore";
import type { SongItem } from "../types/music";
import { reportListened, reportNowPlaying } from "./api/scrobble";
import type { ListenEvent } from "./scrobble/listenTracker";
import { SETTINGS } from "./settings/schema";
import { reportListenEvent, upstreamScrobbleReportAllowed } from "./useScrobbleReporter";

vi.mock("./api/scrobble", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api/scrobble")>();
  return {
    ...actual,
    reportListened: vi.fn(),
    reportNowPlaying: vi.fn(),
  };
});

const song = (id: string): SongItem => ({
  id,
  title: `Song ${id}`,
  artists: [{ name: "Artist", id: null }],
  album: null,
  duration: 200,
  musicVideoType: null,
  thumbnail: "",
  explicit: false,
  videoId: id,
  playlistId: null,
  params: null,
});

const listenedEvent = (track: SongItem): ListenEvent => ({
  kind: "listened",
  track,
  durationMs: 200_000,
  playedMs: 150_000,
  startedAtMs: 1_000,
});

const nowPlayingEvent = (track: SongItem): ListenEvent => ({
  kind: "nowPlaying",
  track,
  durationMs: 200_000,
});

function setSettings(values: Record<string, string>) {
  useAppSettingsStore.setState({ values });
}

const embeddedOn = {
  [SETTINGS.LASTFM_ENABLED]: "true",
  [SETTINGS.LASTFM_API_KEY]: "key",
  [SETTINGS.LASTFM_SECRET]: "secret",
  [SETTINGS.LASTFM_SESSION_KEY]: "session",
};

describe("one scrobbler at a time", () => {
  beforeEach(() => {
    setSettings({});
    vi.clearAllMocks();
  });

  it("lets the upstream reporter run while the embedded scrobbler is off", () => {
    expect(upstreamScrobbleReportAllowed()).toBe(true);
    reportListenEvent(listenedEvent(song("dQw4w9WgXcQ")));
    expect(reportListened).toHaveBeenCalledTimes(1);
    expect(reportNowPlaying).not.toHaveBeenCalled();
  });

  it("announces now playing upstream while the embedded scrobbler is off", () => {
    reportListenEvent(nowPlayingEvent(song("dQw4w9WgXcQ")));
    expect(reportNowPlaying).toHaveBeenCalledTimes(1);
    expect(reportListened).not.toHaveBeenCalled();
  });

  it("stays silent upstream while the embedded scrobbler runs, so a listen reaches Last.fm once", () => {
    setSettings(embeddedOn);
    expect(upstreamScrobbleReportAllowed()).toBe(false);
    reportListenEvent(listenedEvent(song("dQw4w9WgXcQ")));
    reportListenEvent(nowPlayingEvent(song("dQw4w9WgXcQ")));
    expect(reportListened).not.toHaveBeenCalled();
    expect(reportNowPlaying).not.toHaveBeenCalled();
  });

  it("keeps reporting upstream when the embedded switch is on but the keys are missing", () => {
    setSettings({ [SETTINGS.LASTFM_ENABLED]: "true" });
    expect(upstreamScrobbleReportAllowed()).toBe(true);
    reportListenEvent(listenedEvent(song("dQw4w9WgXcQ")));
    expect(reportListened).toHaveBeenCalledTimes(1);
  });
});
