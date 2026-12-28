import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  activePlaybackKind,
  claimPlayback,
  pauseAllPlayback,
  registerPlaybackSurface,
  resetPlaybackArbiter,
  type PlaybackKind,
} from "./playbackArbiter";

function fakeSurface(playing: boolean) {
  const surface = {
    pause: vi.fn(() => {
      state.playing = false;
    }),
    isPlaying: () => state.playing,
  };
  const state = { playing, surface };
  return state;
}

describe("playbackArbiter", () => {
  beforeEach(() => resetPlaybackArbiter());

  it("claiming one surface pauses every other surface that is playing", () => {
    const music = fakeSurface(true);
    const video = fakeSurface(true);
    const title = fakeSurface(false);
    registerPlaybackSurface("music", music.surface);
    registerPlaybackSurface("video", video.surface);
    registerPlaybackSurface("title", title.surface);

    claimPlayback("music");

    expect(activePlaybackKind()).toBe("music");
    expect(music.surface.pause).not.toHaveBeenCalled();
    expect(video.surface.pause).toHaveBeenCalledTimes(1);
    expect(title.surface.pause).not.toHaveBeenCalled();
    expect(video.playing).toBe(false);
  });

  it("a later claim from another surface pauses the first", () => {
    const music = fakeSurface(true);
    const video = fakeSurface(false);
    registerPlaybackSurface("music", music.surface);
    registerPlaybackSurface("video", video.surface);

    claimPlayback("music");
    video.playing = true;
    claimPlayback("video");

    expect(music.surface.pause).toHaveBeenCalledTimes(1);
    expect(activePlaybackKind()).toBe("video");
  });

  it("claiming the active kind again does not pause it", () => {
    const music = fakeSurface(true);
    registerPlaybackSurface("music", music.surface);
    claimPlayback("music");
    claimPlayback("music");
    expect(music.surface.pause).not.toHaveBeenCalled();
  });

  it("a surface whose pause throws does not block the claim or the other pauses", () => {
    const music = fakeSurface(true);
    const broken = {
      pause: () => {
        throw new Error("boom");
      },
      isPlaying: () => true,
    };
    const video = fakeSurface(true);
    registerPlaybackSurface("music", music.surface);
    registerPlaybackSurface("title", broken);
    registerPlaybackSurface("video", video.surface);

    expect(() => claimPlayback("music")).not.toThrow();
    expect(video.surface.pause).toHaveBeenCalledTimes(1);
    expect(activePlaybackKind()).toBe("music");
  });

  it("pauseAllPlayback pauses everything sounding and clears the owner", () => {
    const music = fakeSurface(true);
    const cast = fakeSurface(true);
    const video = fakeSurface(false);
    registerPlaybackSurface("music", music.surface);
    registerPlaybackSurface("cast", cast.surface);
    registerPlaybackSurface("video", video.surface);
    claimPlayback("music");

    pauseAllPlayback();

    expect(music.surface.pause).toHaveBeenCalledTimes(1);
    expect(cast.surface.pause).toHaveBeenCalledTimes(1);
    expect(video.surface.pause).not.toHaveBeenCalled();
    expect(activePlaybackKind()).toBeNull();
  });

  it("unregistered kinds are simply absent, never an error", () => {
    const kinds: PlaybackKind[] = ["music", "video", "title", "cast"];
    for (const kind of kinds) expect(() => claimPlayback(kind)).not.toThrow();
    expect(activePlaybackKind()).toBe("cast");
  });
});
