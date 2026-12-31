import { beforeEach, describe, expect, it, vi } from "vitest";

const settings = new Map<string, string>();
const setSetting = vi.fn(async (key: string, value: string) => void settings.set(key, value));
vi.mock("../lib/api/db", () => ({
  getSetting: async (key: string) => settings.get(key) ?? null,
  setSetting: (key: string, value: string) => setSetting(key, value),
}));
vi.mock("../lib/api/music", () => ({ getMusicQueue: vi.fn() }));
vi.mock("../lib/autoDownload", () => ({ autoDownloadLikedSong: vi.fn() }));
vi.mock("../lib/recap/musicSession", () => ({ recapLikedSong: vi.fn() }));
const officialVideoCache = vi.hoisted(() => ({
  resolution: null as null | { status: "available"; videoId: string },
}));
vi.mock("../lib/officialVideo", () => ({
  readCachedOfficialVideo: () => officialVideoCache.resolution,
}));

import { isTrackLiked, useLikesStore, type LikedItem } from "./useLikesStore";
import type { SongItem } from "../types/music";
import type { VideoSummary } from "../types/video";

const like = (id: string, likedAt: string): LikedItem => ({ kind: "video", id, likedAt, video: { id, title: id, channelName: "c" } });
const newer = like("newer", "2026-02-01T00:00:00.000Z");
const older = like("older", "2026-01-01T00:00:00.000Z");
const ids = () => useLikesStore.getState().items.map((item) => item.id);

describe("useLikesStore many at once", () => {
  beforeEach(() => {
    setSetting.mockClear();
    settings.clear();
    useLikesStore.setState({ items: [newer, older], loaded: true });
  });

  it("removes in one write and puts them back in date order", async () => {
    const removed = await useLikesStore.getState().removeMany([newer]);
    expect(ids()).toEqual(["older"]);
    expect(setSetting).toHaveBeenCalledTimes(1);
    await useLikesStore.getState().restore(removed);
    expect(ids()).toEqual(["newer", "older"]);
  });

  it("rolls back a removal the backend refused", async () => {
    setSetting.mockRejectedValueOnce(new Error("db"));
    await expect(useLikesStore.getState().removeMany([newer])).rejects.toThrow("db");
    expect(ids()).toEqual(["newer", "older"]);
  });

  it("does not duplicate on restore", async () => {
    await useLikesStore.getState().restore([older]);
    expect(ids()).toEqual(["newer", "older"]);
  });
});

const AUDIO_ID = "audioUpload1";
const VIDEO_ID = "officialVid1";

const song = (id: string): SongItem => ({
  id,
  videoId: id,
  title: `Song ${id}`,
  artists: [{ name: "The Band", id: null }],
  album: null,
  duration: 200,
  musicVideoType: "MUSIC_VIDEO_TYPE_ATV",
  thumbnail: "",
  explicit: false,
  playlistId: null,
  params: null,
});

const videoSummary = (id: string): VideoSummary => ({ id, title: `Video ${id}`, channelName: "The Band" });

const musicLike = (id: string, likedAt: string, pairedId?: string): LikedItem => ({
  kind: "music",
  id,
  likedAt,
  song: song(id),
  ...(pairedId ? { pairedId } : {}),
});

const videoLike = (id: string, likedAt: string, pairedId?: string): LikedItem => ({
  kind: "video",
  id,
  likedAt,
  video: videoSummary(id),
  ...(pairedId ? { pairedId } : {}),
});

describe("useLikesStore — a like follows the song", () => {
  beforeEach(() => {
    setSetting.mockClear();
    settings.clear();
    officialVideoCache.resolution = null;
    useLikesStore.setState({ items: [], loaded: true });
  });

  const state = () => useLikesStore.getState();

  it("audio liked → the official video shows liked once the pair is known", async () => {
    useLikesStore.setState({ items: [musicLike(AUDIO_ID, "2026-03-01T00:00:00.000Z")], loaded: true });
    expect(state().isLikedVideo(VIDEO_ID)).toBe(false);

    await state().noteTrackPair(AUDIO_ID, VIDEO_ID);

    expect(state().items).toHaveLength(1);
    expect(state().items[0]?.pairedId).toBe(VIDEO_ID);
    expect(state().isLikedVideo(VIDEO_ID)).toBe(true);
    expect(state().isLikedSong(song(AUDIO_ID))).toBe(true);
    expect(isTrackLiked(state().items, VIDEO_ID)).toBe(true);
  });

  it("video liked → the song shows liked once the pair is known", async () => {
    await state().toggleVideo(videoSummary(VIDEO_ID));
    expect(state().isLikedSong(song(AUDIO_ID))).toBe(false);

    await state().noteTrackPair(AUDIO_ID, VIDEO_ID);

    expect(state().items).toHaveLength(1);
    expect(state().items[0]?.pairedId).toBe(AUDIO_ID);
    expect(state().isLikedSong(song(AUDIO_ID))).toBe(true);
    expect(state().isLikedVideo(VIDEO_ID)).toBe(true);
  });

  it("a song liked with a resolved video carries the pair from birth", async () => {
    officialVideoCache.resolution = { status: "available", videoId: VIDEO_ID };

    await state().toggleSong(song(AUDIO_ID));

    expect(state().items).toHaveLength(1);
    expect(state().items[0]).toMatchObject({ kind: "music", id: AUDIO_ID, pairedId: VIDEO_ID });
    expect(state().isLikedVideo(VIDEO_ID)).toBe(true);
  });

  it("unliking from the video side unlikes the song too", async () => {
    useLikesStore.setState({
      items: [musicLike(AUDIO_ID, "2026-03-01T00:00:00.000Z", VIDEO_ID)],
      loaded: true,
    });

    const nowLiked = await state().toggleVideo(videoSummary(VIDEO_ID));

    expect(nowLiked).toBe(false);
    expect(state().items).toHaveLength(0);
    expect(state().isLikedSong(song(AUDIO_ID))).toBe(false);
    expect(state().isLikedVideo(VIDEO_ID)).toBe(false);
  });

  it("unliking from the song side unlikes the video too", async () => {
    useLikesStore.setState({
      items: [videoLike(VIDEO_ID, "2026-03-01T00:00:00.000Z", AUDIO_ID)],
      loaded: true,
    });

    const nowLiked = await state().toggleSong(song(AUDIO_ID));

    expect(nowLiked).toBe(false);
    expect(state().items).toHaveLength(0);
    expect(state().isLikedVideo(VIDEO_ID)).toBe(false);
  });

  it("liking both presentations before the pair is known merges to ONE like", async () => {
    useLikesStore.setState({
      items: [
        videoLike(VIDEO_ID, "2026-03-02T00:00:00.000Z"),
        musicLike(AUDIO_ID, "2026-03-01T00:00:00.000Z"),
      ],
      loaded: true,
    });
    expect(state().items).toHaveLength(2);

    await state().noteTrackPair(AUDIO_ID, VIDEO_ID);

    // The earlier like survives as the track's single entry, pair attached.
    expect(state().items).toHaveLength(1);
    expect(state().items[0]).toMatchObject({ kind: "music", id: AUDIO_ID, pairedId: VIDEO_ID });
    expect(state().isLikedVideo(VIDEO_ID)).toBe(true);
    expect(state().isLikedSong(song(AUDIO_ID))).toBe(true);
  });

  it("noteTrackPair is a no-op when neither side is liked", async () => {
    await state().noteTrackPair(AUDIO_ID, VIDEO_ID);
    expect(state().items).toHaveLength(0);
    expect(setSetting).not.toHaveBeenCalled();
  });

  it("noteTrackPair does not rewrite an entry that already carries the pair", async () => {
    useLikesStore.setState({
      items: [musicLike(AUDIO_ID, "2026-03-01T00:00:00.000Z", VIDEO_ID)],
      loaded: true,
    });
    await state().noteTrackPair(AUDIO_ID, VIDEO_ID);
    expect(setSetting).not.toHaveBeenCalled();
    expect(state().items).toHaveLength(1);
  });

  it("restoring the pair's other half does not resurrect a second like", async () => {
    useLikesStore.setState({
      items: [musicLike(AUDIO_ID, "2026-03-01T00:00:00.000Z", VIDEO_ID)],
      loaded: true,
    });
    await state().restore([videoLike(VIDEO_ID, "2026-02-01T00:00:00.000Z")]);
    expect(state().items).toHaveLength(1);
    expect(state().items[0]?.kind).toBe("music");
  });

  it("remove by the paired ID takes the track's like with it", async () => {
    useLikesStore.setState({
      items: [musicLike(AUDIO_ID, "2026-03-01T00:00:00.000Z", VIDEO_ID)],
      loaded: true,
    });
    await state().remove("video", VIDEO_ID);
    expect(state().items).toHaveLength(0);
  });

  it("legacy entries without a pair keep working by their own ID", async () => {
    useLikesStore.setState({ items: [musicLike(AUDIO_ID, "2026-03-01T00:00:00.000Z")], loaded: true });
    expect(state().isLikedSong(song(AUDIO_ID))).toBe(true);
    expect(state().isLikedVideo(AUDIO_ID)).toBe(true);
    const nowLiked = await state().toggleSong(song(AUDIO_ID));
    expect(nowLiked).toBe(false);
    expect(state().items).toHaveLength(0);
  });
});
