import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CastDevice, CastSessionSnapshot } from "../lib/cast/api";
import type { SongItem } from "../types/music";
import { useSleepTimerStore } from "./useSleepTimerStore";

const mockCastApi = {
  discover: vi.fn(),
  connect: vi.fn(),
  load: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  seek: vi.fn(),
  setVolume: vi.fn(),
  syncState: vi.fn(),
  stop: vi.fn(),
  status: vi.fn(),
  onStatus: vi.fn(),
};

const mockResolveMusicStream = vi.fn();
const mockResolveStreamInfo = vi.fn();
const mockOfficialPause = vi.fn();

vi.mock("../lib/cast/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/cast/api")>("../lib/cast/api");
  return {
    ...actual,
    castApi: mockCastApi,
  };
});

vi.mock("../lib/musicStreamResolution", () => ({
  resolveMusicStream: (...args: unknown[]) => mockResolveMusicStream(...args),
  prefetchMusicStream: vi.fn(),
  invalidateMusicStream: vi.fn(),
  isResolveTimeout: () => false,
}));

vi.mock("../lib/streamResolution", () => ({
  resolveStreamInfo: (...args: unknown[]) => mockResolveStreamInfo(...args),
  prefetchStreamInfo: vi.fn(),
}));

vi.mock("../lib/officialVideo", () => ({
  resolveOfficialVideo: vi.fn(async () => ({ status: "unavailable", videoId: null, video: null, reason: "not_found" })),
}));

vi.mock("../lib/officialVideoPlayback", () => ({
  getOfficialVideoController: () => ({ pause: mockOfficialPause }),
  getOfficialVideoCurrentTime: () => 0,
}));

const mockStation = vi.hoisted(() => ({
  genius: true,
  fetchPage: vi.fn(),
  expand: vi.fn(),
  rank: vi.fn(),
}));

vi.mock("../lib/musicStation", () => ({
  geniusEnabled: () => mockStation.genius,
  discoveryLevel: () => "more",
  targetNovelty: () => 0.65,
  // Mirrors the real lane rule: with Genius off, a plain track station does
  // not take the Genius lane (the radio session serves it instead).
  geniusLaneFor: (station: unknown) =>
    mockStation.genius || (station as { type?: string } | null)?.type === "multi-artist",
  trackStation: (seed: unknown) => ({ type: "track", seed, continuation: "cont-1" }),
  fetchStationPage: (...args: unknown[]) => mockStation.fetchPage(...args),
  expandStationCandidates: (...args: unknown[]) => mockStation.expand(...args),
  rankStationBatch: (...args: unknown[]) => mockStation.rank(...args),
  stationFallback: async () => [],
  multiArtistStation: () => null,
  recallMultiArtistSeeds: async () => [],
}));

vi.mock("../lib/audio/musicAudioEngine", () => ({
  // Full surface: the canonical music store now runs its real transport in
  // these tests, and its non-cast paths touch the whole engine API.
  musicAudioEngine: {
    pause: vi.fn(),
    play: vi.fn(async () => {}),
    seek: vi.fn(),
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    wantsAac: () => false,
    getCurrentTime: vi.fn(() => 0),
    getDuration: vi.fn(() => 0),
    cancelCrossfade: vi.fn(),
    armCrossfade: vi.fn(),
    setProcessingConfig: vi.fn(),
    getActiveFormat: vi.fn(() => null),
    setSourceSampleRate: vi.fn(),
    isDirect: vi.fn(() => false),
    preload: vi.fn(),
    isCrossfading: vi.fn(() => false),
    crossfadeToPreloaded: vi.fn(async () => false),
    activatePreloaded: vi.fn(() => false),
    clearPreload: vi.fn(() => null),
    getActiveLoudness: vi.fn(() => -3),
    setLoudness: vi.fn(),
    load: vi.fn(async () => {}),
    seekWhenReady: vi.fn(),
    stop: vi.fn(),
    getContextState: vi.fn(() => "running"),
    getBufferedEnd: vi.fn(() => 10),
    getErrorCode: vi.fn(() => null),
    getErrorMessage: vi.fn(() => null),
    getSpeed: vi.fn(() => 1),
    holdForSkip: vi.fn(),
    replay: vi.fn(),
    getNativeState: vi.fn(() => null),
    getAnalyser: vi.fn(() => null),
  },
}));

const { useCastStore } = await import("./useCastStore");
const { useMusicPlayerStore } = await import("./useMusicPlayerStore");
const { usePlayerStore } = await import("./usePlayerStore");
const { useDjSession } = await import("../lib/djSession");
const { resolveOfficialVideo } = await import("../lib/officialVideo");

const DEVICE: CastDevice = {
  id: "cc-1",
  name: "Living Room TV",
  model: "Chromecast Ultra",
  host: "192.168.1.42",
  port: 8009,
  supportsVideo: true,
  supportsAudio: true,
};

function makeSong(n: number): SongItem {
  return {
    id: `song-${n}`,
    title: `Track ${n}`,
    artists: [{ name: `Artist ${n}`, id: `a-${n}` }],
    album: { name: `Album ${n}`, id: `alb-${n}` },
    duration: 200,
    musicVideoType: null,
    thumbnail: `https://example.com/art-${n}.jpg`,
    explicit: false,
    videoId: `vid-${n}`,
    playlistId: null,
    params: null,
  };
}

function makeSnapshot(overrides: Partial<CastSessionSnapshot> = {}): CastSessionSnapshot {
  return {
    connected: true,
    device: DEVICE,
    appId: "E5A55C89",
    sessionId: "sess-1",
    transportId: "web-1",
    mediaSessionId: 10,
    playerState: "PLAYING",
    idleReason: null,
    currentTime: 24,
    duration: 200,
    volume: 0.8,
    muted: false,
    ...overrides,
  };
}

describe("useCastStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCastApi.syncState.mockResolvedValue(undefined);
    mockCastApi.play.mockResolvedValue(undefined);
    mockCastApi.pause.mockResolvedValue(undefined);
    mockCastApi.seek.mockResolvedValue(undefined);
    mockCastApi.setVolume.mockResolvedValue(undefined);
    mockCastApi.stop.mockResolvedValue({ lastPositionSeconds: 42, wasPlaying: true });
    mockCastApi.connect.mockResolvedValue(makeSnapshot());
    mockCastApi.load.mockResolvedValue(makeSnapshot());
    mockResolveMusicStream.mockResolvedValue({
      videoId: "vid-1",
      audioUrl: "http://127.0.0.1:41000/stream/vid-1",
      mimeType: "audio/mp4",
      itag: 140,
      bitrate: 128000,
      approxDurationMs: 200000,
      loudnessDb: null,
      perceptualLoudnessDb: null,
      expiresInSeconds: 3600,
      usedClient: "WEB",
    });

    useCastStore.setState({
      devices: [],
      isDiscovering: false,
      connectionState: "idle",
      activeDevice: null,
      error: null,
      mediaKind: null,
      canonicalKind: null,
      savedSession: null,
      queue: [],
      unshuffledQueue: null,
      currentIndex: 0,
      playerState: "IDLE",
      currentTime: 0,
      duration: 0,
      volume: 1,
      muted: false,
      isShuffle: false,
      repeatMode: "none",
      repeatModeBeforeOne: "none",
    });

    usePlayerStore.setState({
      currentVideo: null,
      queue: [],
      currentIndex: 0,
      isPlaying: false,
      currentTime: 0,
      pipHandoff: null,
    });

    // The canonical player now drives advances, so its per-session played
    // bookkeeping starts fresh for each test, like a fresh app session.
    useDjSession.setState({ played: [] });
    const songs = [makeSong(1), makeSong(2), makeSong(3)];
    useMusicPlayerStore.setState({
      currentTrack: songs[0],
      queue: songs,
      currentIndex: 0,
      progress: 24,
      isPlaying: true,
      isShuffle: false,
      repeatMode: "none",
      repeatModeBeforeOne: "none",
      videoMode: false,
      officialVideoId: null,
      officialVideoAuto: false,
      officialVideoResolution: null,
      playedIds: [],
      station: null,
      restoredPaused: false,
    });
  });

  it("surfaces discovery stage errors cleanly", async () => {
    mockCastApi.discover.mockRejectedValueOnce({
      stage: "discovery",
      message: "mDNS socket blocked",
    });
    const list = await useCastStore.getState().discover();
    expect(list).toEqual([]);
    expect(useCastStore.getState().error).toEqual({
      stage: "discovery",
      message: "mDNS socket blocked",
    });
  });

  it("surfaces connect stage errors without silent fallback", async () => {
    mockCastApi.connect.mockRejectedValueOnce({
      stage: "connect",
      message: "Receiver rejected app E5A55C89 (NOT_FOUND)",
    });

    await useCastStore.getState().startCast(DEVICE, "audio");
    const state = useCastStore.getState();
    expect(state.connectionState).toBe("error");
    expect(state.activeDevice).toBeNull();
    expect(state.error?.stage).toBe("connect");
    expect(state.error?.message).toContain("E5A55C89");
    expect(mockCastApi.load).not.toHaveBeenCalled();
  });

  it("loads current music queue with rich metadata and controls transport", async () => {
    await useCastStore.getState().startCast(DEVICE, "audio");
    const state = useCastStore.getState();
    expect(state.connectionState).toBe("connected");
    expect(state.playerState).toBe("PLAYING");
    expect(mockCastApi.load).toHaveBeenCalledWith(
      expect.objectContaining({
        contentUrl: "http://127.0.0.1:41000/stream/vid-1",
        metadata: expect.objectContaining({
          title: "Track 1",
          artist: "Artist 1",
          album: "Album 1",
          mediaKind: "audio",
        }),
      }),
    );

    await useCastStore.getState().togglePlay();
    expect(mockCastApi.pause).toHaveBeenCalledTimes(1);
    expect(useCastStore.getState().playerState).toBe("PAUSED");

    await useCastStore.getState().seek(90);
    expect(mockCastApi.seek).toHaveBeenCalledWith(90);
    expect(useCastStore.getState().currentTime).toBe(90);

    await useCastStore.getState().setVolume(0.5);
    expect(mockCastApi.setVolume).toHaveBeenCalledWith(0.5, false);
  });

  it("enforces the repeat-1 break rule on next, previous, and queue jump", async () => {
    await useCastStore.getState().startCast(DEVICE, "audio");
    // Repeat is canonical state now: the cast controls delegate to the
    // music player, whose rule breaks repeat-1, and the mirror follows.
    useMusicPlayerStore.setState({ repeatMode: "one", repeatModeBeforeOne: "all" });

    await useCastStore.getState().next();
    expect(useCastStore.getState().repeatMode).toBe("all");
    expect(useCastStore.getState().currentIndex).toBe(1);

    useMusicPlayerStore.setState({ repeatMode: "one", repeatModeBeforeOne: "none", progress: 1 });
    await useCastStore.getState().previous();
    expect(useCastStore.getState().repeatMode).toBe("none");
    expect(useCastStore.getState().currentIndex).toBe(0);

    useMusicPlayerStore.setState({ repeatMode: "one", repeatModeBeforeOne: "all" });
    await useCastStore.getState().jumpToQueueIndex(2);
    expect(useCastStore.getState().repeatMode).toBe("all");
    expect(useCastStore.getState().currentIndex).toBe(2);
  });

  it("toggles shuffle while keeping the current track pinned and restores order", async () => {
    await useCastStore.getState().startCast(DEVICE, "audio");
    await useCastStore.getState().toggleShuffle();
    expect(useCastStore.getState().isShuffle).toBe(true);
    expect(useCastStore.getState().queue[0]?.id).toBe("vid-1");

    await useCastStore.getState().toggleShuffle();
    expect(useCastStore.getState().isShuffle).toBe(false);
    expect(useCastStore.getState().queue.map((q) => q.id)).toEqual(["vid-1", "vid-2", "vid-3"]);
  });

  it("stops casting and returns playback locally at the last cast position", async () => {
    // The hand-back seam is the canonical loader: stopCast resumes the
    // CURRENT queue index at the receiver's last position — the queue
    // itself is never rebuilt or replaced.
    const realLoadIndex = useMusicPlayerStore.getState()._loadIndex;
    const loadIndexSpy = vi.fn(async () => {});
    useMusicPlayerStore.setState({ _loadIndex: loadIndexSpy });

    await useCastStore.getState().startCast(DEVICE, "audio");
    await useCastStore.getState().stopCast();

    expect(mockCastApi.stop).toHaveBeenCalledTimes(1);
    expect(useCastStore.getState().connectionState).toBe("idle");
    expect(useCastStore.getState().activeDevice).toBeNull();
    expect(loadIndexSpy).toHaveBeenCalledWith(0, { resumeAt: 42, autoplay: true });
    expect(useMusicPlayerStore.getState().queue).toHaveLength(3);
    // Restore the real loader: later tests drive the canonical transport.
    useMusicPlayerStore.setState({ _loadIndex: realLoadIndex });
  });
  it("casts VIDEO remux when Official Video is on in the music player (not audio)", async () => {
    useMusicPlayerStore.setState({
      videoMode: true,
      officialVideoId: "official-vid-1",
      officialVideoAuto: true,
    });
    mockResolveStreamInfo.mockResolvedValue({
      streamId: "s1",
      localUrl: "http://127.0.0.1:41001/stream/136",
      expiresAt: "2026-12-16T00:00:00Z",
      variants: [{
        id: "136", localUrl: "http://127.0.0.1:41001/stream/136", qualityLabel: "720p",
        mimeType: 'video/mp4; codecs="avc1.4D401F"', height: 720, isDefault: false,
        isPlayable: true, hasAudio: false, isVideoOnly: true, deliveryMethod: "adaptive",
      }],
      captions: [],
      audioTracks: [{ id: "a1", label: "Original", localUrl: "http://127.0.0.1:41001/stream/opus", available: true }],
    });
    await useCastStore.getState().startCast(DEVICE);
    expect(mockOfficialPause).toHaveBeenCalled();
    // Local engines are paused (above), while the canonical isPlaying
    // mirrors the receiver: the player IS playing — on the TV.
    expect(useMusicPlayerStore.getState().isPlaying).toBe(true);
    expect(mockResolveStreamInfo).toHaveBeenCalledWith("official-vid-1");
    // The current track casts as video, never audio. (The next-track
    // prefetch may legitimately probe vid-2's own official-video fallback.)
    expect(mockResolveMusicStream).not.toHaveBeenCalledWith(
      "vid-1",
      expect.anything(),
      expect.anything(),
    );
    expect(useCastStore.getState().mediaKind).toBe("video");
    expect(mockCastApi.load).toHaveBeenCalledWith(expect.objectContaining({
      contentType: "video/mp4",
      sourceKind: "remux-mp4",
      metadata: expect.objectContaining({ mediaKind: "video", title: "Track 1" }),
    }));
  });

  describe("Watch surface vs a music-canonical video cast (2026-12-31 founder session)", () => {
    // Her exact setup: a song playing as its official video on the TV —
    // the cast session's canonical store is MUSIC (mediaKind "video"),
    // while the Watch surface holds the same video in the VIDEO store.
    // Before the fix, the video store's transport gates keyed only on
    // canonicalKind === "video", so a play press in the big window started
    // a second, local playback while the TV sat paused.
    async function startOfficialVideoCast() {
      useMusicPlayerStore.setState({
        videoMode: true,
        officialVideoId: "official-vid-1",
        officialVideoAuto: true,
      });
      mockResolveStreamInfo.mockResolvedValue({
        streamId: "s1",
        localUrl: "http://127.0.0.1:41001/stream/136",
        expiresAt: "2026-12-16T00:00:00Z",
        variants: [{
          id: "136", localUrl: "http://127.0.0.1:41001/stream/136", qualityLabel: "720p",
          mimeType: 'video/mp4; codecs="avc1.4D401F"', height: 720, isDefault: false,
          isPlayable: true, hasAudio: false, isVideoOnly: true, deliveryMethod: "adaptive",
        }],
        captions: [],
        audioTracks: [{ id: "a1", label: "Original", localUrl: "http://127.0.0.1:41001/stream/opus", available: true }],
      });
      await useCastStore.getState().startCast(DEVICE);
      expect(useCastStore.getState().canonicalKind).toBe("music");
      expect(useCastStore.getState().mediaKind).toBe("video");
      expect(useCastStore.getState().queue[useCastStore.getState().currentIndex]?.id).toBe("official-vid-1");
    }

    function openSameVideoOnWatchSurface() {
      const video = { id: "official-vid-1", title: "Track 1 (Official Video)", channelName: "Artist 1" };
      usePlayerStore.setState({
        currentVideo: video,
        queue: [video],
        currentIndex: 0,
        isPlaying: false,
        currentTime: 0,
      });
    }

    it("routes a Watch-surface play press to the receiver — no local engine start", async () => {
      await startOfficialVideoCast();
      openSameVideoOnWatchSurface();

      // She pauses via the CastBar; the TV sits paused at the cast position.
      await useCastStore.getState().togglePlay();
      expect(useCastStore.getState().playerState).toBe("PAUSED");
      mockCastApi.play.mockClear();
      mockCastApi.pause.mockClear();

      // The play press in the big window (the video store's play seam).
      usePlayerStore.getState().setIsPlaying(true);

      // The receiver resumes; the local store's playing flag — the flag
      // the local element obeys — never flips, so no local engine starts.
      expect(mockCastApi.play).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(useCastStore.getState().playerState).toBe("PLAYING"));
      expect(usePlayerStore.getState().isPlaying).toBe(false);

      // And the pause direction routes too.
      usePlayerStore.getState().setIsPlaying(false);
      expect(mockCastApi.pause).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(useCastStore.getState().playerState).toBe("PAUSED"));
      expect(usePlayerStore.getState().isPlaying).toBe(false);
    });

    it("opening the same video on the Watch surface joins the cast instead of loading locally or re-loading the TV", async () => {
      await startOfficialVideoCast();
      const loadsBefore = mockCastApi.load.mock.calls.length;

      usePlayerStore.getState().setCurrentVideo({
        id: "official-vid-1",
        title: "Track 1 (Official Video)",
        channelName: "Artist 1",
      });

      expect(mockCastApi.load.mock.calls.length).toBe(loadsBefore);
      expect(usePlayerStore.getState().isPlaying).toBe(false);
      expect(useCastStore.getState().connectionState).toBe("connected");
    });

    it("stopping the cast hands the position to BOTH stores when the Watch surface shows the same video", async () => {
      const realLoadIndex = useMusicPlayerStore.getState()._loadIndex;
      const loadIndexSpy = vi.fn(async () => {});
      useMusicPlayerStore.setState({ _loadIndex: loadIndexSpy });
      await startOfficialVideoCast();
      openSameVideoOnWatchSurface();
      usePlayerStore.setState({ currentTime: 3 }); // the Watch surface's stale local position

      await useCastStore.getState().stopCast();

      expect(mockCastApi.stop).toHaveBeenCalledTimes(1);
      expect(useCastStore.getState().connectionState).toBe("idle");
      // The canonical (music) store resumes at the cast position — the
      // one local playback that comes back.
      expect(loadIndexSpy).toHaveBeenCalledWith(0, { resumeAt: 42, autoplay: true });
      // The video store does NOT play, but its position is stamped to the
      // cast position, so a later resume from the Watch surface starts
      // at 42 too — not at its stale 3.
      expect(usePlayerStore.getState().isPlaying).toBe(false);
      expect(usePlayerStore.getState().currentTime).toBe(42);
      useMusicPlayerStore.setState({ _loadIndex: realLoadIndex });
    });

    it("stopping a PAUSED cast leaves a single paused local state at the cast position in both stores", async () => {
      await startOfficialVideoCast();
      openSameVideoOnWatchSurface();
      await useCastStore.getState().togglePlay(); // paused on the TV, as she left it
      mockCastApi.stop.mockResolvedValueOnce({ lastPositionSeconds: 42, wasPlaying: false });

      await useCastStore.getState().stopCast();

      const music = useMusicPlayerStore.getState();
      expect(music.isPlaying).toBe(false);
      expect(music.restoredPaused).toBe(true);
      expect(music.progress).toBe(42);
      expect(usePlayerStore.getState().isPlaying).toBe(false);
      expect(usePlayerStore.getState().currentTime).toBe(42);
    });
  });

  it("mirrors canonical queue edits to the receiver while casting", async () => {
    await useCastStore.getState().startCast(DEVICE, "audio");
    expect(useCastStore.getState().queue.map((q) => q.id)).toEqual(["vid-1", "vid-2", "vid-3"]);

    // An edit in the one player's queue (here: remove Track 2) reaches the
    // cast queue and the receiver's synced state — no frozen snapshot.
    useMusicPlayerStore.getState().removeFromQueue(1);
    expect(useCastStore.getState().queue.map((q) => q.id)).toEqual(["vid-1", "vid-3"]);
    expect(mockCastApi.syncState).toHaveBeenCalled();
  });

  it("keeps a paused player paused through the cast handoff", async () => {
    useMusicPlayerStore.setState({ isPlaying: false });
    await useCastStore.getState().startCast(DEVICE, "audio");
    expect(mockCastApi.load).toHaveBeenCalledWith(expect.objectContaining({ autoplay: false }));
    expect(mockCastApi.pause).toHaveBeenCalled();
    expect(useCastStore.getState().playerState).toBe("PAUSED");
  });

  it("treats re-selecting the active device as a no-op", async () => {
    await useCastStore.getState().startCast(DEVICE, "audio");
    const loads = mockCastApi.load.mock.calls.length;
    await useCastStore.getState().startCast(DEVICE, "audio");
    expect(mockCastApi.connect).toHaveBeenCalledTimes(1);
    expect(mockCastApi.load).toHaveBeenCalledTimes(loads);
    expect(useCastStore.getState().connectionState).toBe("connected");
  });

  it("hands playback back paused at the last position when the receiver drops", async () => {
    await useCastStore.getState().startCast(DEVICE, "audio");
    useCastStore.getState().applySnapshot(makeSnapshot({ currentTime: 33 }));
    useCastStore.getState().applySnapshot(makeSnapshot({ connected: false }));

    expect(useCastStore.getState().connectionState).toBe("idle");
    const music = useMusicPlayerStore.getState();
    expect(music.isPlaying).toBe(false);
    expect(music.restoredPaused).toBe(true);
    expect(music.progress).toBe(33);
    expect(music.queue).toHaveLength(3);
    expect(music.currentTrack?.id).toBe("song-1");
  });

  it("pauses the receiver when another surface claims playback", async () => {
    const { claimPlayback } = await import("../lib/playbackArbiter");
    await useCastStore.getState().startCast(DEVICE, "audio");
    expect(useCastStore.getState().playerState).toBe("PLAYING");

    claimPlayback("video");
    expect(mockCastApi.pause).toHaveBeenCalled();
    expect(useCastStore.getState().playerState).toBe("PAUSED");
    expect(useMusicPlayerStore.getState().isPlaying).toBe(false);
  });

  it("routes the canonical player's own Next to the receiver, never the local engine", async () => {
    await useCastStore.getState().startCast(DEVICE, "audio");
    const loadsBefore = mockCastApi.load.mock.calls.length;

    useMusicPlayerStore.getState().next();
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    expect(mockCastApi.load).toHaveBeenCalledTimes(loadsBefore + 1);
    expect(mockCastApi.load.mock.calls[loadsBefore]?.[0].metadata.title).toBe("Track 2");
    expect(useMusicPlayerStore.getState().currentIndex).toBe(1);
  });

  it("sends the player's shared volume to the receiver at connect", async () => {
    useMusicPlayerStore.setState({ volume: 0.4, isMuted: false });
    await useCastStore.getState().startCast(DEVICE, "audio");
    // The player's volume is sent to the receiver at connect; from there
    // the cast volume follows the receiver's own reports (applySnapshot).
    expect(mockCastApi.setVolume).toHaveBeenCalledWith(0.4, false);
  });

  it("drives the receiver from OS media commands while casting", async () => {
    const { runMediaCommand } = await import("../lib/mediaSessionArbiter");
    await useCastStore.getState().startCast(DEVICE, "audio");

    expect(runMediaCommand("toggle")).toBe(true);
    expect(mockCastApi.pause).toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(runMediaCommand("toggle")).toBe(true);
    expect(mockCastApi.play).toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(runMediaCommand("next")).toBe(true);
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(mockCastApi.load.mock.calls[mockCastApi.load.mock.calls.length - 1]?.[0].metadata.title).toBe("Track 2");
  });

  it("switches the TV to the official video when the toggle is hit while casting", async () => {
    mockResolveStreamInfo.mockResolvedValue({
      streamId: "s1",
      localUrl: "http://127.0.0.1:41001/stream/136",
      expiresAt: "2026-12-16T00:00:00Z",
      variants: [{
        id: "136", localUrl: "http://127.0.0.1:41001/stream/136", qualityLabel: "720p",
        mimeType: 'video/mp4; codecs="avc1.4D401F"', height: 720, isDefault: false,
        isPlayable: true, hasAudio: false, isVideoOnly: true, deliveryMethod: "adaptive",
      }],
      captions: [],
      audioTracks: [{ id: "a1", label: "Original", localUrl: "http://127.0.0.1:41001/stream/opus", available: true }],
    });
    await useCastStore.getState().startCast(DEVICE, "audio");
    expect(useCastStore.getState().mediaKind).toBe("audio");

    useMusicPlayerStore.getState().enterOfficialVideo("official-vid-1");
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(useMusicPlayerStore.getState().videoMode).toBe(true);
    expect(useCastStore.getState().mediaKind).toBe("video");
    const videoLoad = mockCastApi.load.mock.calls[mockCastApi.load.mock.calls.length - 1]?.[0];
    expect(videoLoad.contentType).toBe("video/mp4");
    expect(videoLoad.metadata.mediaKind).toBe("video");

    useMusicPlayerStore.getState().exitOfficialVideo();
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(useCastStore.getState().mediaKind).toBe("audio");
    const audioLoad = mockCastApi.load.mock.calls[mockCastApi.load.mock.calls.length - 1]?.[0];
    expect(audioLoad.metadata.mediaKind).toBe("audio");
  });

  it("ignores stop while load/remux pending so it cannot fire after LOAD", async () => {
    await useCastStore.getState().startCast(DEVICE, "audio");
    useCastStore.setState({ isLoading: true });
    await useCastStore.getState().stopCast();
    expect(mockCastApi.stop).not.toHaveBeenCalled();
    expect(useCastStore.getState().connectionState).toBe("connected");
  });

  describe("finish advance (the 2026-12-28 queue-burn regression)", () => {
    const flush = async (ticks = 12) => {
      for (let i = 0; i < ticks; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };

    const finishedSnapshot = (mediaSessionId: number, currentTime = 200) =>
      makeSnapshot({ playerState: "IDLE", idleReason: "FINISHED", mediaSessionId, currentTime });

    beforeEach(() => {
      mockStation.genius = true;
      mockStation.fetchPage.mockImplementation(async (station: unknown) => ({
        songs: [makeSong(7), makeSong(8)],
        station: { ...(station as object), continuation: null },
      }));
      mockStation.expand.mockImplementation(async (station: unknown, songs: unknown) => ({
        station,
        songs,
      }));
      mockStation.rank.mockImplementation(async (songs: unknown[]) => songs.slice(0, 10));
    });

    it("advances exactly once when the same FINISHED snapshot is delivered three times", async () => {
      await useCastStore.getState().startCast(DEVICE, "audio");
      expect(mockCastApi.load).toHaveBeenCalledTimes(1);

      // Her log's burst: the Rust cast-status event, the CastBar 2 s poll,
      // and the load() result all deliver the same finished session.
      useCastStore.getState().applySnapshot(finishedSnapshot(42));
      useCastStore.getState().applySnapshot(finishedSnapshot(42));
      // A re-delivery whose clock differs slightly is not a duplicate tuple,
      // but the session has already advanced — it must not advance again.
      useCastStore.getState().applySnapshot(finishedSnapshot(42, 199.4));
      await flush();

      expect(mockCastApi.load).toHaveBeenCalledTimes(2);
      expect(useCastStore.getState().currentIndex).toBe(1);
      expect(mockCastApi.load.mock.calls[1]?.[0].metadata.title).toBe("Track 2");
    });

    it("does not advance when the sleep timer takes the track's end", async () => {
      await useCastStore.getState().startCast(DEVICE, "audio");
      expect(mockCastApi.load).toHaveBeenCalledTimes(1);

      useSleepTimerStore.getState().startEndOfSong(false);
      useCastStore.getState().applySnapshot(finishedSnapshot(42));
      await flush();

      // The timer expired at the boundary: no next-track load, and the
      // timer consumed itself instead of firing again on a later track.
      expect(mockCastApi.load).toHaveBeenCalledTimes(1);
      expect(useCastStore.getState().currentIndex).toBe(0);
      expect(useSleepTimerStore.getState().mode).toBe("off");
    });

    it("never stacks loads while an advance load is still landing", async () => {
      await useCastStore.getState().startCast(DEVICE, "audio");
      expect(mockCastApi.load).toHaveBeenCalledTimes(1);

      // The advance load hangs (stream resolution on a loaded 2-core box).
      const pendingLoad: { resolve: ((snap: CastSessionSnapshot) => void) | null } = { resolve: null };
      mockCastApi.load.mockImplementationOnce(
        () => new Promise<CastSessionSnapshot>((resolve) => { pendingLoad.resolve = resolve; }),
      );

      useCastStore.getState().applySnapshot(finishedSnapshot(42));
      await flush(4);
      expect(mockCastApi.load).toHaveBeenCalledTimes(2);
      expect(useCastStore.getState().currentIndex).toBe(1);

      // While it hangs: the poll re-delivers the finished snapshot, and a
      // manual Next lands on the same boundary. Neither may start a
      // parallel load — the Next coalesces behind the in-flight one.
      useCastStore.getState().applySnapshot(finishedSnapshot(42));
      void useCastStore.getState().next();
      await flush(4);
      expect(mockCastApi.load).toHaveBeenCalledTimes(2);

      pendingLoad.resolve?.(makeSnapshot({ mediaSessionId: 43 }));
      await flush();

      // Exactly one more load: the coalesced Next, for Track 3. No burst,
      // no duplicate Track 2 load.
      expect(mockCastApi.load).toHaveBeenCalledTimes(3);
      expect(mockCastApi.load.mock.calls.map((call) => call[0].metadata.title)).toEqual([
        "Track 1",
        "Track 2",
        "Track 3",
      ]);
      expect(useCastStore.getState().currentIndex).toBe(2);
    });

    it("refills the queue from the station at its end when Genius is on, then advances", async () => {
      // A fresh listening session: earlier tests in this file let the DJ
      // serve songs 7/8 already, and the canonical session rightly never
      // re-serves a track it already played. dismiss() resets that
      // session bookkeeping the same way it does in the app.
      useMusicPlayerStore.getState().dismiss();
      const songs = [makeSong(1), makeSong(2), makeSong(3)];
      useMusicPlayerStore.setState({
        currentTrack: songs[0],
        queue: songs,
        currentIndex: 0,
        progress: 24,
        isPlaying: true,
        playedIds: [],
        station: null,
      });
      useDjSession.setState({ played: [] });

      await useCastStore.getState().startCast(DEVICE, "audio");
      await useCastStore.getState().jumpToQueueIndex(2);
      expect(useCastStore.getState().queue).toHaveLength(3);
      const loadsBefore = mockCastApi.load.mock.calls.length;

      useCastStore.getState().applySnapshot(finishedSnapshot(77));
      await flush();

      expect(mockStation.fetchPage).toHaveBeenCalled();
      const state = useCastStore.getState();
      expect(state.queue).toHaveLength(5);
      expect(state.queue[3]?.id).toBe("vid-7");
      expect(state.currentIndex).toBe(3);
      expect(mockCastApi.load).toHaveBeenCalledTimes(loadsBefore + 1);
      expect(mockCastApi.load.mock.calls[mockCastApi.load.mock.calls.length - 1]?.[0].metadata.title).toBe("Track 7");
    });

    it("does not refill at queue end when Genius is off — playback just ends", async () => {
      mockStation.genius = false;
      await useCastStore.getState().startCast(DEVICE, "audio");
      await useCastStore.getState().jumpToQueueIndex(2);
      const loadsBefore = mockCastApi.load.mock.calls.length;

      useCastStore.getState().applySnapshot(finishedSnapshot(78));
      await flush();

      expect(mockStation.fetchPage).not.toHaveBeenCalled();
      expect(useCastStore.getState().queue).toHaveLength(3);
      expect(useCastStore.getState().currentIndex).toBe(2);
      expect(mockCastApi.load).toHaveBeenCalledTimes(loadsBefore);
    });
  });

  describe("boundary failure recovery (Defect D, founder session 2026-12-31)", () => {
    const flush = async (ticks = 12) => {
      for (let i = 0; i < ticks; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };

    const waitFor = async (cond: () => boolean, timeoutMs = 9000) => {
      const deadline = Date.now() + timeoutMs;
      while (!cond()) {
        if (Date.now() > deadline) throw new Error("waitFor timed out");
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };

    const finishedSnapshot = (mediaSessionId: number) =>
      makeSnapshot({ playerState: "IDLE", idleReason: "FINISHED", mediaSessionId, currentTime: 200 });

    const lastLoadTitle = () =>
      mockCastApi.load.mock.calls[mockCastApi.load.mock.calls.length - 1]?.[0].metadata.title;

    beforeEach(() => {
      mockStation.genius = true;
      mockStation.fetchPage.mockImplementation(async (station: unknown) => ({
        songs: [makeSong(7), makeSong(8)],
        station: { ...(station as object), continuation: null },
      }));
      mockStation.expand.mockImplementation(async (station: unknown, songs: unknown) => ({
        station,
        songs,
      }));
      mockStation.rank.mockImplementation(async (songs: unknown[]) => songs.slice(0, 10));
    });

    const startLoneItemCast = async () => {
      // The founder session's shape: ONE deliberately opened item in a
      // music-canonical queue of one (hers was the song's official video;
      // the advance path keys on the canonical kind, not the surface).
      useMusicPlayerStore.getState().dismiss();
      const song = makeSong(1);
      useMusicPlayerStore.setState({
        currentTrack: song,
        queue: [song],
        currentIndex: 0,
        progress: 24,
        isPlaying: true,
        playedIds: [],
        station: null,
      });
      useDjSession.setState({ played: [] });
      await useCastStore.getState().startCast(DEVICE, "audio");
      expect(useCastStore.getState().queue).toHaveLength(1);
      expect(mockCastApi.load).toHaveBeenCalledTimes(1);
    };

    it("refills and advances when a lone-item cast queue ends", async () => {
      await startLoneItemCast();

      useCastStore.getState().applySnapshot(finishedSnapshot(42));
      await flush();

      // The DJ refill fired for a queue born as a single item, and the
      // run stepped onto the first refilled track — never silence.
      expect(mockStation.fetchPage).toHaveBeenCalled();
      const state = useCastStore.getState();
      expect(state.queue).toHaveLength(3);
      expect(state.queue[1]?.id).toBe("vid-7");
      expect(state.currentIndex).toBe(1);
      expect(lastLoadTitle()).toBe("Track 7");
    });

    it("retries a boundary load that fails once (remux storm) and the run continues", async () => {
      await startLoneItemCast();

      // The advance's load of the refilled track dies in the remux storm.
      mockCastApi.load.mockRejectedValueOnce(new Error("Cast remux could not produce the complete stream"));
      useCastStore.getState().applySnapshot(finishedSnapshot(43));
      await flush();
      expect(useCastStore.getState().playerState).toBe("IDLE");
      expect(useCastStore.getState().error).not.toBeNull();

      // The bounded recovery retries the SAME item; when it lands, the
      // run is alive again on the refilled track.
      await waitFor(() => mockCastApi.load.mock.calls.length >= 3);
      await flush();
      expect(lastLoadTitle()).toBe("Track 7");
      const state = useCastStore.getState();
      expect(state.currentIndex).toBe(1);
      expect(state.queue).toHaveLength(3);
      expect(state.playerState).toBe("PLAYING");
    }, 20000);

    it("steps past a repeatedly failing item into the refill instead of ending in silence", async () => {
      await startLoneItemCast();

      // The refilled Track 7's load fails on the advance AND on the
      // recovery's retry (the source is down, not just stormy).
      mockCastApi.load
        .mockRejectedValueOnce(new Error("Cast remux failed"))
        .mockRejectedValueOnce(new Error("Cast remux failed"));
      useCastStore.getState().applySnapshot(finishedSnapshot(44));
      await flush();

      // After the retries the recovery steps past the dead item to the
      // next refilled track — the queue-end run survives.
      await waitFor(() => mockCastApi.load.mock.calls.length >= 4);
      await flush();
      expect(lastLoadTitle()).toBe("Track 8");
      const state = useCastStore.getState();
      expect(state.currentIndex).toBe(2);
      expect(state.playerState).toBe("PLAYING");
    }, 25000);

    it("reloads the current item at the death position when the receiver dies mid-play (IDLE/ERROR)", async () => {
      await useCastStore.getState().startCast(DEVICE, "audio");
      expect(mockCastApi.load).toHaveBeenCalledTimes(1);

      useCastStore.getState().applySnapshot(
        makeSnapshot({ playerState: "PLAYING", mediaSessionId: 55, currentTime: 80 }),
      );
      // The stream the receiver was reading vanished mid-play: IDLE with
      // ERROR, never a FINISHED — the old code advanced on nothing here.
      useCastStore.getState().applySnapshot(
        makeSnapshot({ playerState: "IDLE", idleReason: "ERROR", mediaSessionId: 55, currentTime: 123 }),
      );
      await flush();

      expect(mockCastApi.load).toHaveBeenCalledTimes(2);
      const reload = mockCastApi.load.mock.calls[1]?.[0];
      expect(reload.metadata.title).toBe("Track 1");
      expect(reload.startTimeSeconds).toBe(123);

      // The same death re-delivered (poll + event) must not reload twice.
      useCastStore.getState().applySnapshot(
        makeSnapshot({ playerState: "IDLE", idleReason: "ERROR", mediaSessionId: 55, currentTime: 124 }),
      );
      await flush();
      expect(mockCastApi.load).toHaveBeenCalledTimes(2);
    });
  });

  describe("presentation flips (Defect E, founder session 2026-12-31)", () => {
    const flush = async (ticks = 12) => {
      for (let i = 0; i < ticks; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };

    const waitFor = async (cond: () => boolean, timeoutMs = 9000) => {
      const deadline = Date.now() + timeoutMs;
      while (!cond()) {
        if (Date.now() > deadline) throw new Error("waitFor timed out");
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };

    const remuxStreamInfo = {
      streamId: "s1",
      localUrl: "http://127.0.0.1:41001/stream/136",
      expiresAt: "2026-12-16T00:00:00Z",
      variants: [{
        id: "136", localUrl: "http://127.0.0.1:41001/stream/136", qualityLabel: "720p",
        mimeType: 'video/mp4; codecs="avc1.4D401F"', height: 720, isDefault: false,
        isPlayable: true, hasAudio: false, isVideoOnly: true, deliveryMethod: "adaptive",
      }],
      captions: [],
      audioTracks: [{ id: "a1", label: "Original", localUrl: "http://127.0.0.1:41001/stream/opus", available: true }],
    };

    const loadCall = (n: number) => mockCastApi.load.mock.calls[n]?.[0];

    beforeEach(() => {
      vi.mocked(resolveOfficialVideo).mockResolvedValue({
        status: "available",
        videoId: "official-vid-1",
        video: makeSong(1),
        reason: null,
      });
      mockResolveStreamInfo.mockResolvedValue(remuxStreamInfo);
    });

    it("carries the position across flips and makes duplicate flips no-ops", async () => {
      await useCastStore.getState().startCast(DEVICE, "audio");
      expect(mockCastApi.load).toHaveBeenCalledTimes(1);

      // The receiver is 42 s into the track when she flips to video.
      useCastStore.getState().applySnapshot(
        makeSnapshot({ playerState: "PLAYING", mediaSessionId: 60, currentTime: 42 }),
      );
      await useCastStore.getState().switchMediaKind("video");
      expect(mockCastApi.load).toHaveBeenCalledTimes(2);
      // The flip load starts where the track already was — never at 0 —
      // and carries the stable remux cache identity.
      expect(loadCall(1)).toEqual(expect.objectContaining({
        startTimeSeconds: 42,
        sourceKind: "remux-mp4",
        remuxCacheKey: expect.stringMatching(/^official-vid-1\|/),
      }));
      expect(useCastStore.getState().mediaKind).toBe("video");

      // Flipping to the presentation already on the TV is a no-op.
      await useCastStore.getState().switchMediaKind("video");
      expect(mockCastApi.load).toHaveBeenCalledTimes(2);

      // Flip back to audio at 77 s: position carries in this direction too.
      useCastStore.getState().applySnapshot(
        makeSnapshot({ playerState: "PLAYING", mediaSessionId: 61, currentTime: 77 }),
      );
      await useCastStore.getState().switchMediaKind("audio");
      expect(mockCastApi.load).toHaveBeenCalledTimes(3);
      expect(loadCall(2).startTimeSeconds).toBe(77);
      expect(loadCall(2).metadata.mediaKind).toBe("audio");

      // The music store's own enter path (toggle / auto re-entry): the
      // flip loads at the mirrored progress, and re-entering while the
      // TV already shows video issues NO load at all — the re-entry
      // storm that restarted her track three times in ~50 s is dead.
      useMusicPlayerStore.setState({ progress: 66 });
      useMusicPlayerStore.getState().enterOfficialVideo("official-vid-1");
      await flush();
      expect(mockCastApi.load).toHaveBeenCalledTimes(4);
      expect(loadCall(3)).toEqual(expect.objectContaining({
        startTimeSeconds: 66,
        sourceKind: "remux-mp4",
      }));
      useMusicPlayerStore.getState().enterOfficialVideo("official-vid-1");
      await flush();
      expect(mockCastApi.load).toHaveBeenCalledTimes(4);

      // Exit carries the position back to audio.
      useMusicPlayerStore.setState({ progress: 88 });
      useMusicPlayerStore.getState().exitOfficialVideo();
      await flush();
      expect(mockCastApi.load).toHaveBeenCalledTimes(5);
      expect(loadCall(4).startTimeSeconds).toBe(88);
      expect(loadCall(4).metadata.mediaKind).toBe("audio");
    });

    it("surfaces an IDLE answer to a video load and retries the SAME video — never bounces to audio", async () => {
      useMusicPlayerStore.setState({
        videoMode: true,
        officialVideoId: "official-vid-1",
        officialVideoAuto: true,
      });
      // The receiver answers the video load IDLE instead of PLAYING —
      // her 11:44:33 load. The old session then silently fell back to an
      // audio load; now the sender says what happened and the bounded
      // recovery retries the same video item.
      mockCastApi.load.mockResolvedValueOnce(
        makeSnapshot({ playerState: "IDLE", idleReason: null, mediaSessionId: 77, currentTime: 0 }),
      );
      await useCastStore.getState().startCast(DEVICE);
      expect(mockCastApi.load).toHaveBeenCalledTimes(1);
      expect(useCastStore.getState().error?.message).toContain("didn't start the video");

      await waitFor(() => mockCastApi.load.mock.calls.length >= 2);
      await flush();
      expect(loadCall(1).metadata.mediaKind).toBe("video");
      expect(loadCall(1).sourceKind).toBe("remux-mp4");
      expect(useCastStore.getState().playerState).toBe("PLAYING");
      expect(useCastStore.getState().error).toBeNull();
      // No load in this test ever presented audio.
      for (const call of mockCastApi.load.mock.calls) {
        expect(call[0].metadata.mediaKind).toBe("video");
      }
    }, 20000);

    it("advances the RUN in video when a video presentation finishes — no audio re-presentation", async () => {
      useMusicPlayerStore.setState({
        videoMode: true,
        officialVideoId: "official-vid-1",
        officialVideoAuto: true,
      });
      await useCastStore.getState().startCast(DEVICE);
      expect(mockCastApi.load).toHaveBeenCalledTimes(1);
      expect(loadCall(0).metadata.mediaKind).toBe("video");

      // Her 11:47 shape: the video item ends and the run must move on to
      // the NEXT track in the same presentation — not drop back to audio.
      useCastStore.getState().applySnapshot(
        makeSnapshot({ playerState: "IDLE", idleReason: "FINISHED", mediaSessionId: 88, currentTime: 200 }),
      );
      await flush();

      expect(mockCastApi.load).toHaveBeenCalledTimes(2);
      expect(loadCall(1).metadata.title).toBe("Track 2");
      expect(loadCall(1).metadata.mediaKind).toBe("video");
      expect(loadCall(1).sourceKind).toBe("remux-mp4");
      expect(useCastStore.getState().currentIndex).toBe(1);
    });
  });
});
