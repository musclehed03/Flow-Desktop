import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SongItem } from "../types/music";
import {
  classifyTrackOwnOfficialVideo,
  clearOfficialVideoCache,
  officialVideoUnavailableReasonText,
  resolveOfficialVideo,
  resolveOfficialVideoFromCandidates,
} from "./officialVideo";

const mockSearchMusicTyped = vi.fn();
vi.mock("./api/music", () => ({
  searchMusicTyped: (...args: unknown[]) => mockSearchMusicTyped(...args),
}));

const makeSong = (overrides: Partial<SongItem> = {}): SongItem => ({
  id: "song-1",
  videoId: "song-1",
  title: "Blinding Lights",
  artists: [{ name: "The Weeknd", id: "UC-weeknd" }],
  album: { name: "After Hours", id: "alb-1" },
  duration: 202,
  musicVideoType: "MUSIC_VIDEO_TYPE_ATV",
  thumbnail: "https://example.com/cover.jpg",
  explicit: false,
  playlistId: null,
  params: null,
  ...overrides,
});

describe("officialVideo metadata detection", () => {
  beforeEach(() => {
    clearOfficialVideoCache();
    mockSearchMusicTyped.mockReset();
  });

  it("recognizes a genuine OMV track immediately without network search", async () => {
    const omv = makeSong({
      id: "omv-1",
      videoId: "omv-1",
      title: "Blinding Lights (Official Video)",
      musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
      duration: 263,
    });

    expect(classifyTrackOwnOfficialVideo(omv)).toEqual({
      kind: "available",
      videoId: "omv-1",
      video: omv,
    });

    const resolved = await resolveOfficialVideo(omv);
    expect(resolved).toEqual({ status: "available", videoId: "omv-1", video: omv, reason: null });
    expect(mockSearchMusicTyped).not.toHaveBeenCalled();
  });

  it("refuses lyric videos and reports lyric_video_only", () => {
    const base = makeSong();
    const lyricCandidate = makeSong({
      id: "lyr-1",
      videoId: "lyr-1",
      title: "Blinding Lights (Official Lyric Video)",
      musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
    });

    const result = resolveOfficialVideoFromCandidates(base, [lyricCandidate]);
    expect(result).toEqual({ status: "unavailable", videoId: null, video: null, reason: "lyric_video_only" });
    expect(officialVideoUnavailableReasonText("lyric_video_only")).toMatch(/lyric/i);
  });

  it("refuses official audio, visualizers, and - Topic channels and reports audio_only", () => {
    const base = makeSong();
    const audioCandidate = makeSong({
      id: "aud-1",
      videoId: "aud-1",
      title: "Blinding Lights (Official Audio)",
      musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
    });
    const visualizerCandidate = makeSong({
      id: "vis-1",
      videoId: "vis-1",
      title: "Blinding Lights (Official Visualizer)",
      musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
    });
    const topicCandidate = makeSong({
      id: "top-1",
      videoId: "top-1",
      title: "Blinding Lights",
      artists: [{ name: "The Weeknd - Topic", id: null }],
      musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
    });

    expect(resolveOfficialVideoFromCandidates(base, [audioCandidate]).reason).toBe("audio_only");
    expect(resolveOfficialVideoFromCandidates(base, [visualizerCandidate]).reason).toBe("audio_only");
    expect(resolveOfficialVideoFromCandidates(base, [topicCandidate]).reason).toBe("audio_only");
    expect(officialVideoUnavailableReasonText("audio_only")).toMatch(/audio|visualizer/i);
  });

  it("refuses live, remix, and acoustic versions and reports alternate_version_only", () => {
    const base = makeSong();
    const live = makeSong({
      id: "live-1",
      videoId: "live-1",
      title: "Blinding Lights (Live)",
      musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
    });

    expect(resolveOfficialVideoFromCandidates(base, [live]).reason).toBe("alternate_version_only");
  });

  it("refuses UGC uploads and reports unofficial_upload_only", () => {
    const base = makeSong();
    const ugc = makeSong({
      id: "ugc-1",
      videoId: "ugc-1",
      title: "Blinding Lights (Official Video)",
      musicVideoType: "MUSIC_VIDEO_TYPE_UGC",
    });

    expect(resolveOfficialVideoFromCandidates(base, [ugc]).reason).toBe("unofficial_upload_only");
  });

  it("picks the real OMV when mixed with lyric and audio candidates", () => {
    const base = makeSong();
    const lyric = makeSong({
      id: "lyr-1",
      videoId: "lyr-1",
      title: "Blinding Lights (Official Lyric Video)",
      musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
    });
    const audio = makeSong({
      id: "aud-1",
      videoId: "aud-1",
      title: "Blinding Lights (Official Audio)",
      musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
    });
    const realMv = makeSong({
      id: "mv-real",
      videoId: "mv-real",
      title: "The Weeknd - Blinding Lights (Official Video)",
      musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
      duration: 263,
    });

    const result = resolveOfficialVideoFromCandidates(base, [lyric, audio, realMv]);
    expect(result).toEqual({ status: "available", videoId: "mv-real", video: realMv, reason: null });
  });

  it("marks local tracks and podcasts unavailable without network calls", async () => {
    const local = makeSong({ id: "local_0123456789abcdef", videoId: "local_0123456789abcdef" });
    const podcast = makeSong({ id: "pod-1", videoId: "pod-1", musicVideoType: "MUSIC_VIDEO_TYPE_PODCAST_EPISODE" });

    expect(await resolveOfficialVideo(local)).toEqual({
      status: "unavailable",
      videoId: null,
      video: null,
      reason: "local_track",
    });
    expect(await resolveOfficialVideo(podcast)).toEqual({
      status: "unavailable",
      videoId: null,
      video: null,
      reason: "podcast",
    });
    expect(mockSearchMusicTyped).not.toHaveBeenCalled();
  });

  it("caches search lookups per track and handles search failures gracefully", async () => {
    const base = makeSong({ id: "atv-99", videoId: "atv-99" });
    const mv = makeSong({
      id: "mv-99",
      videoId: "mv-99",
      title: "Blinding Lights (Official Video)",
      musicVideoType: "MUSIC_VIDEO_TYPE_OMV",
    });
    mockSearchMusicTyped.mockResolvedValueOnce({
      sections: [{ title: "Videos", items: [{ type: "song", ...mv }] }],
      continuation: null,
    });

    const first = await resolveOfficialVideo(base);
    const second = await resolveOfficialVideo(base);
    expect(first.status).toBe("available");
    expect(second).toEqual(first);
    expect(mockSearchMusicTyped).toHaveBeenCalledTimes(1);

    const failingTrack = makeSong({ id: "atv-fail", videoId: "atv-fail", title: "Offline Song" });
    mockSearchMusicTyped.mockRejectedValueOnce(new Error("offline"));
    const failed = await resolveOfficialVideo(failingTrack);
    expect(failed).toEqual({ status: "unavailable", videoId: null, video: null, reason: "lookup_failed" });
  });
});
