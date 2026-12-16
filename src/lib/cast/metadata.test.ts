import { describe, expect, it } from "vitest";

import type { MusicStreamInfo, SongItem } from "../../types/music";
import type { StreamInfo, VideoSummary } from "../../types/video";
import {
  buildQueuePreview,
  mapSongToCastMetadata,
  mapVideoToCastMetadata,
  selectCastAudioSource,
  selectCastVideoSource,
  songToCastQueueItem,
} from "./metadata";

function makeSong(overrides: Partial<SongItem> = {}): SongItem {
  return {
    id: "song-1",
    title: "Velvet Static",
    artists: [{ name: "Dollhouse Deviants", id: "art-1" }],
    album: { name: "After Hours", id: "alb-1" },
    duration: 215,
    musicVideoType: null,
    thumbnail: "https://lh3.googleusercontent.com/cover=w120-h120",
    explicit: false,
    videoId: "vid-song-1",
    playlistId: null,
    params: null,
    ...overrides,
  };
}

function makeVideo(overrides: Partial<VideoSummary> = {}): VideoSummary {
  return {
    id: "vid-1",
    title: "Live Studio Session",
    channelName: "Dollhouse Deviants",
    thumbnailUrl: "https://i.ytimg.com/vi/vid-1/hqdefault.jpg",
    durationSeconds: 612,
    ...overrides,
  };
}

describe("Cast metadata mapping", () => {
  it("maps a music track with title, artist, album, and artwork", () => {
    const meta = mapSongToCastMetadata(makeSong());
    expect(meta.mediaKind).toBe("audio");
    expect(meta.title).toBe("Velvet Static");
    expect(meta.artist).toBe("Dollhouse Deviants");
    expect(meta.album).toBe("After Hours");
    expect(meta.artworkUrl).toContain("lh3.googleusercontent.com");
    expect(meta.durationSeconds).toBe(215);
  });

  it("never emits blank title or artist for music tracks (anti-generic)", () => {
    const meta = mapSongToCastMetadata(
      makeSong({ title: "   ", artists: [{ name: "", id: null }], album: null, thumbnail: "" }),
    );
    expect(meta.title).toBe("Untitled Track");
    expect(meta.artist).toBe("Unknown Artist");
    expect(meta.album).toBeNull();
    expect(meta.artworkUrl).toContain("vid-song-1");
  });

  it("maps a video summary with title, channel, and thumbnail", () => {
    const meta = mapVideoToCastMetadata(makeVideo());
    expect(meta.mediaKind).toBe("video");
    expect(meta.title).toBe("Live Studio Session");
    expect(meta.artist).toBe("Dollhouse Deviants");
    expect(meta.artworkUrl).toBe("https://i.ytimg.com/vi/vid-1/hqdefault.jpg");
    expect(meta.durationSeconds).toBe(612);
  });

  it("never emits blank title or channel for videos", () => {
    const meta = mapVideoToCastMetadata(makeVideo({ title: "", channelName: "  ", thumbnailUrl: null }));
    expect(meta.title).toBe("Untitled Video");
    expect(meta.artist).toBe("Unknown Channel");
    expect(meta.artworkUrl).toContain("vid-1");
  });

  it("selects progressive MP4 over HLS/DASH for video casting (Chromecast-safe)", () => {
    const base: StreamInfo = {
      streamId: "s1",
      localUrl: "http://127.0.0.1:41001/stream/v1",
      expiresAt: "2026-12-13T00:00:00Z",
      variants: [],
      captions: [],
      audioTracks: [],
    };
    // No variant codec metadata: HLS (avc1/mp4a) beats unknown-codec progressive.
    expect(selectCastVideoSource({ ...base, hlsManifestUrl: "http://127.0.0.1:41001/hls/v1.m3u8" })).toEqual({
      contentUrl: "http://127.0.0.1:41001/hls/v1.m3u8",
      contentType: "application/x-mpegURL",
      codec: "hls",
      sourceKind: "hls",
    });
    expect(
      selectCastVideoSource({ ...base, localUrl: "", hlsManifestUrl: "http://127.0.0.1:41001/hls/v1.m3u8" }),
    ).toEqual({
      contentUrl: "http://127.0.0.1:41001/hls/v1.m3u8",
      contentType: "application/x-mpegURL",
      codec: "hls",
      sourceKind: "hls",
    });
    // DASH-only (Opus/AV1 sets) is not Chromecast-safe: staged error, not a TV 905.
    expect(() =>
      selectCastVideoSource({ ...base, localUrl: "", dashManifestUrl: "http://127.0.0.1:41001/dash/v1.mpd" }),
    ).toThrowError(expect.objectContaining({ stage: "load" }));
    expect(selectCastVideoSource(base)).toEqual({
      contentUrl: "http://127.0.0.1:41001/stream/v1",
      contentType: "video/mp4",
      codec: "unknown",
      sourceKind: "legacy-progressive",
    });
  });

  it("picks muxed H.264+AAC over AV1/VP9 progressive for Cast (905 regression)", () => {
    const variant = (id: string, mimeType: string, height: number, hasAudio = true) => ({
      id,
      localUrl: `http://127.0.0.1:41001/stream/${id}`,
      qualityLabel: `${height}p`,
      mimeType,
      height,
      isDefault: false,
      isPlayable: true,
      hasAudio,
      isVideoOnly: !hasAudio,
      deliveryMethod: hasAudio ? "progressive" : "adaptive",
    });
    const info: StreamInfo = {
      streamId: "s2",
      localUrl: "http://127.0.0.1:41001/stream/av01",
      expiresAt: "2026-12-13T00:00:00Z",
      variants: [
        variant("av01", 'video/mp4; codecs="av01.0.08M.08, opus"', 1080),
        variant("vp9", 'video/webm; codecs="vp9, opus"', 720),
        variant("18", 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', 360),
        variant("22", 'video/mp4; codecs="avc1.64001F, mp4a.40.2"', 720),
        variant("137", 'video/mp4; codecs="avc1.640028"', 1080, false),
      ],
      captions: [],
      audioTracks: [],
    };
    expect(selectCastVideoSource(info)).toEqual({
      contentUrl: "http://127.0.0.1:41001/stream/22",
      contentType: "video/mp4",
      codec: "avc1+mp4a",
      sourceKind: "progressive-mp4",
    });
    // Muxed avc1+mp4a MP4 beats HLS even when an HLS manifest exists
    // (beta7.3 Bedroom: HLS manifest fetched, no segments, 905 at 0:00).
    expect(
      selectCastVideoSource({ ...info, hlsManifestUrl: "http://127.0.0.1:41001/hls/v.m3u8" }).sourceKind,
    ).toBe("progressive-mp4");
    // No compatible codec and no HLS: staged load error naming codecs, not a TV 905.
    const incompatible: StreamInfo = {
      ...info,
      variants: [variant("av01", 'video/mp4; codecs="av01.0.08M.08, opus"', 1080)],
    };
    expect(() => selectCastVideoSource(incompatible)).toThrowError(
      expect.objectContaining({ stage: "load", message: expect.stringContaining("av01") }),
    );
    // HLS beats incompatible progressive.
    expect(
      selectCastVideoSource({ ...incompatible, hlsManifestUrl: "http://127.0.0.1:41001/hls/v.m3u8" }),
    ).toEqual({
      contentUrl: "http://127.0.0.1:41001/hls/v.m3u8",
      contentType: "application/x-mpegURL",
      codec: "hls",
      sourceKind: "hls",
    });
  });

  it("remuxes avc1 video-only + Opus audio instead of stalling YouTube HLS (beta7.4 BUFFERING)", () => {
    const variant = (id: string, mimeType: string, height: number) => ({
      id, localUrl: `http://127.0.0.1:41001/stream/${id}`, qualityLabel: `${height}p`,
      mimeType, height, isDefault: false, isPlayable: true, hasAudio: false,
      isVideoOnly: true, deliveryMethod: "adaptive",
    });
    const info: StreamInfo = {
      streamId: "s3", localUrl: "", expiresAt: "2026-12-13T00:00:00Z",
      variants: [variant("137", 'video/mp4; codecs="avc1.640028"', 1080),
                 variant("136", 'video/mp4; codecs="avc1.4D401F"', 720)],
      captions: [],
      audioTracks: [{ id: "a1", label: "Original", localUrl: "http://127.0.0.1:41001/stream/opus",
        mimeType: 'audio/webm; codecs="opus"', isDefault: true, available: true }],
      hlsManifestUrl: "http://127.0.0.1:41001/hls/v.m3u8",
    };
    expect(selectCastVideoSource(info)).toEqual({
      contentUrl: "http://127.0.0.1:41001/stream/136",
      contentType: "application/x-mpegURL",
      codec: "avc1+aac-remux",
      sourceKind: "remux-mp4",
      remuxVideoUrl: "http://127.0.0.1:41001/stream/136",
      remuxAudioUrl: "http://127.0.0.1:41001/stream/opus",
    });
  });

  it("strips codec parameters from audio MIME type for Cast LOAD", () => {
    const info: MusicStreamInfo = {
      videoId: "v1",
      audioUrl: "http://127.0.0.1:41001/stream/a1",
      mimeType: 'audio/mp4; codecs="mp4a.40.2"',
      itag: 140,
      bitrate: 128000,
      approxDurationMs: 200000,
      loudnessDb: null,
      perceptualLoudnessDb: null,
      expiresInSeconds: 3600,
      usedClient: "WEB",
    };
    expect(selectCastAudioSource(info)).toEqual({
      contentUrl: "http://127.0.0.1:41001/stream/a1",
      contentType: "audio/mp4",
    });
  });

  it("builds a queue preview starting from currentIndex", () => {
    const items = [1, 2, 3, 4].map((n) => songToCastQueueItem(makeSong({ id: `s-${n}`, videoId: `v-${n}`, title: `Track ${n}` })));
    const preview = buildQueuePreview(items, 1);
    expect(preview).toHaveLength(3);
    expect(preview[0]?.title).toBe("Track 2");
    expect(preview[0]?.isCurrent).toBe(true);
    expect(preview[1]?.isCurrent).toBe(false);
  });
});
