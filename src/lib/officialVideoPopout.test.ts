import { describe, expect, it } from "vitest";
import { defaultPopoutRect, resizePopout, shouldSnapFullscreen, stageModeClass, VIDEO_COLUMN_CLASS, DISSOLVE_MS } from "./officialVideoPopout";
import { playEntryQueues } from "./playEntry";
import type { SongItem } from "../types/music";
const t = (id: string, type: string | null) => ({ id, videoId: id, musicVideoType: type }) as SongItem;
describe("pop-out default + resize", () => {
  it("same place/size every select, bottom-right 480x270", () => {
    expect(defaultPopoutRect(1920, 1080)).toEqual({ x: 1416, y: 786, width: 480, height: 270 });
    expect(defaultPopoutRect(1920, 1080)).toEqual(defaultPopoutRect(1920, 1080));
  });
  it("finger resize corners/edges, min clamp, snap near-full", () => {
    const r = defaultPopoutRect(1920, 1080);
    expect(resizePopout(r, "se", 160, 90, 1920, 1080).width).toBe(640);
    expect(resizePopout(r, "nw", 9999, 9999, 1920, 1080).width).toBe(320);
    expect(shouldSnapFullscreen({ x: 0, y: 0, width: 1800, height: 900 }, 1920, 1080)).toBe(true);
    expect(DISSOLVE_MS).toBeGreaterThanOrEqual(500); expect(DISSOLVE_MS).toBeLessThanOrEqual(750);
  });
});
describe("play entry queues", () => {
  it("music vs videos, deduped", () => {
    const q = playEntryQueues([t("a", "MUSIC_VIDEO_TYPE_ATV"), t("b", "MUSIC_VIDEO_TYPE_OMV"), t("a", "MUSIC_VIDEO_TYPE_ATV"), t("c", null)]);
    expect(q.music.map(x => x.id)).toEqual(["a", "c"]); expect(q.videos.map(x => x.id)).toEqual(["b"]);
  });
});

describe("official video stage presentation", () => {
  it("fullscreen stage fills window (fixed inset-0), popout/inline distinct", () => {
    expect(stageModeClass("fullscreen")).toContain("fixed inset-0");
    expect(stageModeClass("fullscreen")).toContain("h-full w-full");
    expect(stageModeClass("popout")).toContain("fixed z-50");
    expect(stageModeClass("inline")).toContain("relative h-full w-full");
  });
  it("inline video column is window-sized 16:9, not album-art max-w-2xl", () => {
    expect(VIDEO_COLUMN_CLASS).toContain("96vw");
    expect(VIDEO_COLUMN_CLASS).toContain("16/9");
    expect(VIDEO_COLUMN_CLASS).not.toContain("max-w-2xl");
  });
});
