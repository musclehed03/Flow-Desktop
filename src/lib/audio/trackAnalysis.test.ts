import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeBackend } = vi.hoisted(() => ({ invokeBackend: vi.fn() }));
vi.mock("../api/errors", () => ({ invokeBackend }));
vi.mock("../api/downloads", () => ({
  getOfflineStream: vi.fn(async (videoId: string) => ({
    url: `http://127.0.0.1/offline/${videoId}`,
    contentType: "audio/mp4",
    artworkUrl: null,
    lyrics: null,
    loudnessDb: null,
    captions: [],
  })),
}));
vi.mock("../api/localMedia", () => ({
  getLocalStream: vi.fn(async (id: string) => ({ url: `http://127.0.0.1/local/${id}` })),
}));
vi.mock("../localMediaId", () => ({
  isLocalMediaId: (id: string) => id.startsWith("local:"),
}));

import type { SongItem } from "../../types/music";
import { planCrossfade } from "./crossfade";
import {
  attachCachedTransition,
  cachedTransition,
  feedStreamAnalysisPcm,
  onTrackTransitionResolved,
  requestDownloadTransition,
  setStreamAnalysisTrack,
} from "./trackAnalysis";

/** Backend answers keyed by command; tests override `finishResult`. */
let finishResult: { transition: unknown } = { transition: { bpm: 120, musicalKey: "8A" } };
let backendCalls: Array<{ command: string; args?: Record<string, unknown> }> = [];

const FAKE_BUFFER = {
  numberOfChannels: 1,
  length: 44_100,
  sampleRate: 44_100,
  getChannelData: () => new Float32Array(44_100),
};

beforeEach(() => {
  vi.resetAllMocks();
  finishResult = { transition: { bpm: 120, musicalKey: "8A" } };
  backendCalls = [];
  invokeBackend.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    backendCalls.push({ command, args });
    if (command === "track_analysis_finish") return finishResult;
    return undefined;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })),
  );
  vi.stubGlobal(
    "OfflineAudioContext",
    class {
      decodeAudioData = async () => FAKE_BUFFER;
    },
  );
});

const song = (id: string): SongItem => ({
  id,
  title: id,
  artists: [],
  album: null,
  duration: 200,
  musicVideoType: null,
  thumbnail: "",
  explicit: false,
  videoId: id,
  playlistId: null,
  params: null,
});

describe("trackAnalysis download route", () => {
  it("runs begin → feed → finish and caches the measured transition", async () => {
    const result = await requestDownloadTransition("dl-1");
    expect(result).toEqual({ bpm: 120, musicalKey: "8A" });
    const commands = backendCalls.map((call) => call.command);
    expect(commands[0]).toBe("track_analysis_begin");
    expect(commands).toContain("track_analysis_feed");
    expect(commands[commands.length - 1]).toBe("track_analysis_finish");
    expect(backendCalls[0]!.args).toEqual({ trackId: "dl-1", mode: "full" });

    // Cache hit: a second request makes no new backend calls.
    backendCalls = [];
    await expect(requestDownloadTransition("dl-1")).resolves.toEqual({ bpm: 120, musicalKey: "8A" });
    expect(backendCalls).toEqual([]);
    expect(cachedTransition("dl-1")).toEqual({ bpm: 120, musicalKey: "8A" });
  });

  it("caches the brain's abstention instead of re-analyzing per play", async () => {
    finishResult = { transition: null };
    await expect(requestDownloadTransition("dl-2")).resolves.toBeNull();
    expect(cachedTransition("dl-2")).toBeNull();
    backendCalls = [];
    await expect(requestDownloadTransition("dl-2")).resolves.toBeNull();
    expect(backendCalls).toEqual([]);
  });

  it("does not cache a decode failure, so a later play can retry", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) })));
    await expect(requestDownloadTransition("dl-3")).resolves.toBeNull();
    expect(cachedTransition("dl-3")).toBeUndefined();
  });

  it("notifies listeners when an analysis resolves", async () => {
    const seen: Array<[string, unknown]> = [];
    const off = onTrackTransitionResolved((videoId, result) => seen.push([videoId, result]));
    await requestDownloadTransition("dl-4");
    off();
    expect(seen).toEqual([["dl-4", { bpm: 120, musicalKey: "8A" }]]);
  });
});

describe("attachCachedTransition", () => {
  it("attaches a cached transition and leaves unknown tracks untouched", async () => {
    await requestDownloadTransition("attach-1");
    const attached = attachCachedTransition(song("attach-1"));
    expect(attached.transition).toEqual({ bpm: 120, musicalKey: "8A" });
    const unknown = song("attach-unknown");
    expect(attachCachedTransition(unknown)).toBe(unknown);
    const already = { ...song("attach-1"), transition: { bpm: 99 } };
    expect(attachCachedTransition(already)).toBe(already);
  });
});

describe("trackAnalysis streaming route", () => {
  it("feeds tap PCM to the current track and finishes it when the track changes", async () => {
    setStreamAnalysisTrack("stream-1");
    await vi.waitFor(() => {
      expect(backendCalls.some((call) => call.command === "track_analysis_begin" && call.args?.trackId === "stream-1")).toBe(true);
    });
    feedStreamAnalysisPcm(new Float32Array(2048), 48_000, 2);
    await vi.waitFor(() => {
      expect(backendCalls.some((call) => call.command === "track_analysis_feed" && call.args?.trackId === "stream-1")).toBe(true);
    });
    setStreamAnalysisTrack("stream-2");
    await vi.waitFor(() => {
      expect(backendCalls.some((call) => call.command === "track_analysis_finish" && call.args?.trackId === "stream-1")).toBe(true);
    });
    expect(cachedTransition("stream-1")).toEqual({ bpm: 120, musicalKey: "8A" });
    setStreamAnalysisTrack(null);
  });
});

describe("planCrossfade integration", () => {
  it("a populated transition yields the phrase plan; an unset one keeps today's plain plan", () => {
    const populated = { bpm: 120, musicalKey: "8A" };
    const phrase = planCrossfade(6, 30, 20, populated, populated);
    expect(phrase.reason).toBe("phrase");
    const plain = planCrossfade(6, 30, 20, undefined, undefined);
    expect(plain).toEqual({ seconds: 6, delay: 0, incomingStart: 0, reason: "plain" });
    // Same numbers as a transition that was never populated.
    expect(planCrossfade(6, 30, 20, {}, {})).toEqual(plain);
  });

  it("a known key clash yields the short clash fade", () => {
    const plan = planCrossfade(6, 30, 20, { bpm: 120, musicalKey: "8A" }, { bpm: 120, musicalKey: "2A" });
    expect(plan.reason).toBe("clash");
    expect(plan.seconds).toBe(0.35);
  });
});
