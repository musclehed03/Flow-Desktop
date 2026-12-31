import { afterEach, describe, expect, it, vi } from "vitest";

import {
  castCurrentItemId,
  castRoutesVideo,
  registerCastTransport,
  type CastTransport,
} from "./castBridge";

function fakeTransport(overrides: Partial<CastTransport> = {}): CastTransport {
  return {
    isConnected: () => true,
    mediaKind: () => "video",
    canonicalKind: () => "music",
    currentItemId: () => "official-vid-1",
    loadIndex: vi.fn(async () => {}),
    reloadCurrent: vi.fn(async () => {}),
    play: vi.fn(async () => {}),
    pause: vi.fn(async () => {}),
    seek: vi.fn(async () => {}),
    setVolume: vi.fn(async () => {}),
    toggleMute: vi.fn(async () => {}),
    setMediaKind: vi.fn(async () => {}),
    stopAndClear: vi.fn(async () => {}),
    ...overrides,
  };
}

afterEach(() => {
  registerCastTransport(null);
});

describe("castRoutesVideo", () => {
  it("is false with no transport registered", () => {
    expect(castRoutesVideo("official-vid-1")).toBe(false);
    expect(castCurrentItemId()).toBeNull();
  });

  it("is false while the session is not connected", () => {
    registerCastTransport(fakeTransport({ isConnected: () => false }));
    expect(castRoutesVideo("official-vid-1")).toBe(false);
  });

  it("routes any video when the video store is the canonical store", () => {
    registerCastTransport(fakeTransport({ canonicalKind: () => "video", currentItemId: () => "vid-9" }));
    expect(castRoutesVideo("vid-9")).toBe(true);
    expect(castRoutesVideo("some-other-video")).toBe(true);
  });

  it("routes the Watch surface's video when a music cast presents that same video", () => {
    // The 2026-12-31 founder-session case: canonicalKind is "music" (the
    // song owns the queue) but the session's current item is the song's
    // official video, which is exactly what the Watch surface shows.
    registerCastTransport(fakeTransport());
    expect(castRoutesVideo("official-vid-1")).toBe(true);
    expect(castCurrentItemId()).toBe("official-vid-1");
  });

  it("does not route a different video under a music-canonical cast", () => {
    registerCastTransport(fakeTransport());
    expect(castRoutesVideo("an-unrelated-video")).toBe(false);
  });

  it("is false for a missing video id", () => {
    registerCastTransport(fakeTransport({ canonicalKind: () => "video" }));
    expect(castRoutesVideo(null)).toBe(false);
    expect(castRoutesVideo(undefined)).toBe(false);
    expect(castRoutesVideo("")).toBe(false);
  });
});
