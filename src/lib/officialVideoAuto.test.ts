import { describe, expect, it, vi } from "vitest";
vi.mock("./api/settings", () => ({ getAllSettings: vi.fn(() => Promise.resolve({})), setSetting: vi.fn(() => Promise.resolve()) }));
import { useMusicPlayerStore } from "../store/useMusicPlayerStore";
import type { SongItem } from "../types/music";
const track = { id: "t1", title: "Song", artists: [], thumbnail: "" } as unknown as SongItem;
describe("official video auto (NEVER STOP)", () => {
  it("enter starts at beginning, queue untouched, auto on; resolution auto-enters next track", () => {
    useMusicPlayerStore.setState({ currentTrack: track, queue: [track], currentIndex: 0, progress: 42, isPlaying: true, videoMode: false, officialVideoAuto: false });
    useMusicPlayerStore.getState().enterOfficialVideo("mv1");
    let s = useMusicPlayerStore.getState();
    expect(s.progress).toBe(0); expect(s.officialVideoAuto).toBe(true); expect(s.queue).toEqual([track]);
    useMusicPlayerStore.setState({ videoMode: false, officialVideoId: null });
    s.setOfficialVideoResolution({ status: "available", videoId: "mv2", video: null as never, reason: null });
    s = useMusicPlayerStore.getState();
    expect(s.videoMode).toBe(true); expect(s.officialVideoId).toBe("mv2");
    s.toggleOfficialVideo();
    expect(useMusicPlayerStore.getState().officialVideoAuto).toBe(false);
  });
});
