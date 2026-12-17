import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CastDevice, CastSessionSnapshot } from "../lib/cast/api";
import type { SongItem } from "../types/music";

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

vi.mock("../lib/audio/musicAudioEngine", () => ({
  musicAudioEngine: {
    pause: vi.fn(),
    play: vi.fn(),
    seek: vi.fn(),
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    wantsAac: () => false,
  },
}));

const { useCastStore } = await import("./useCastStore");
const { useMusicPlayerStore } = await import("./useMusicPlayerStore");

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
    useCastStore.setState({ repeatMode: "one", repeatModeBeforeOne: "all", currentTime: 1 });

    await useCastStore.getState().next();
    expect(useCastStore.getState().repeatMode).toBe("all");
    expect(useCastStore.getState().currentIndex).toBe(1);

    useCastStore.setState({ repeatMode: "one", repeatModeBeforeOne: "none", currentTime: 1 });
    await useCastStore.getState().previous();
    expect(useCastStore.getState().repeatMode).toBe("none");
    expect(useCastStore.getState().currentIndex).toBe(0);

    useCastStore.setState({ repeatMode: "one", repeatModeBeforeOne: "all" });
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
    const seekSpy = vi.fn();
    const togglePlaySpy = vi.fn();
    useMusicPlayerStore.setState({
      seek: seekSpy,
      togglePlay: togglePlaySpy,
    });

    await useCastStore.getState().startCast(DEVICE, "audio");
    await useCastStore.getState().stopCast();

    expect(mockCastApi.stop).toHaveBeenCalledTimes(1);
    expect(useCastStore.getState().connectionState).toBe("idle");
    expect(useCastStore.getState().activeDevice).toBeNull();
    expect(seekSpy).toHaveBeenCalledWith(42);
    expect(togglePlaySpy).toHaveBeenCalledTimes(1);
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
    expect(useMusicPlayerStore.getState().isPlaying).toBe(false);
    expect(mockResolveStreamInfo).toHaveBeenCalledWith("official-vid-1");
    expect(mockResolveMusicStream).not.toHaveBeenCalled();
    expect(useCastStore.getState().mediaKind).toBe("video");
    expect(mockCastApi.load).toHaveBeenCalledWith(expect.objectContaining({
      contentType: "video/mp4",
      sourceKind: "remux-mp4",
      metadata: expect.objectContaining({ mediaKind: "video", title: "Track 1" }),
    }));
  });

  it("ignores stop while load/remux pending so it cannot fire after LOAD", async () => {
    await useCastStore.getState().startCast(DEVICE, "audio");
    useCastStore.setState({ isLoading: true });
    await useCastStore.getState().stopCast();
    expect(mockCastApi.stop).not.toHaveBeenCalled();
    expect(useCastStore.getState().connectionState).toBe("connected");
  });
});
