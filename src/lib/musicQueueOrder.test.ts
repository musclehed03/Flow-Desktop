import { describe, expect, it } from "vitest";

import type { SongItem } from "../types/music";
import { resetQueueOrder, upcomingIndex, type QueuePosition } from "./musicQueueOrder";

const queue = ["a", "b", "c", "d"].map((id) => ({ id }) as SongItem);
const at = (currentIndex: number, extra: Partial<QueuePosition> = {}): QueuePosition => ({
  queue,
  currentIndex,
  repeatMode: "none",
  ...extra,
});

describe("upcomingIndex", () => {
  it("plays the following track, and nothing after the last", () => {
    expect(upcomingIndex(at(1))).toBe(2);
    expect(upcomingIndex(at(3))).toBe(-1);
  });

  it("wraps with repeat-all and has no next track with repeat-one", () => {
    expect(upcomingIndex(at(3, { repeatMode: "all" }))).toBe(0);
    expect(upcomingIndex(at(1, { repeatMode: "one" }))).toBe(-1);
  });

  it("does not warm a single song a second time under repeat-all", () => {
    expect(upcomingIndex({ queue: queue.slice(0, 1), currentIndex: 0, repeatMode: "all" })).toBe(-1);
  });

  it("has nothing to play from an empty queue", () => {
    expect(upcomingIndex({ ...at(0), queue: [] })).toBe(-1);
  });
  it("follows currentIndex + 1 in fixed shuffled order even when playedIds are passed", () => {
    const songs = ["a", "b", "c"].map((id) => ({ id, videoId: id })) as SongItem[];
    resetQueueOrder();
    expect(upcomingIndex({ queue: songs, currentIndex: 0, isShuffle: true, repeatMode: "none", playedIds: ["a", "b"] })).toBe(1);
    expect(upcomingIndex({ queue: songs, currentIndex: 1, isShuffle: true, repeatMode: "none", playedIds: ["a", "b", "c"] })).toBe(2);
    expect(upcomingIndex({ queue: songs, currentIndex: 2, isShuffle: true, repeatMode: "none", playedIds: ["a", "b", "c"] })).toBe(-1);
    expect(upcomingIndex({ queue: songs, currentIndex: 2, isShuffle: true, repeatMode: "all", playedIds: ["a", "b", "c"] })).toBe(0);
  });

  it("still skips playedIds when shuffle is off and repeat is none", () => {
    const songs = ["a", "b", "c"].map((id) => ({ id, videoId: id })) as SongItem[];
    expect(upcomingIndex({ queue: songs, currentIndex: 0, isShuffle: false, repeatMode: "none", playedIds: ["a", "b"] })).toBe(2);
    expect(upcomingIndex({ queue: songs, currentIndex: 0, isShuffle: false, repeatMode: "all", playedIds: ["a", "b"] })).toBe(1);
  });
});
