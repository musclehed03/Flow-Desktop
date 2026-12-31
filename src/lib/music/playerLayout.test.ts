import { describe, expect, it } from "vitest";

import {
  PLAYER_DEFAULT_ART,
  PLAYER_MAX_ART,
  PLAYER_MIN_VISIBLE_ART,
  VIDEO_SLID_GAP,
  VIDEO_SLID_MIN_COLUMN_WIDTH,
  computeNowPlayingLayout,
  computePlayerViewportLayout,
  computeSlidStage,
  getToolbarButtonMetrics,
} from "./playerLayout";

describe("computePlayerViewportLayout", () => {
  it("uses regular single-row toolbar and side-pane queue on full desktop viewports", () => {
    const layout = computePlayerViewportLayout(1440, 900);
    expect(layout.toolbarDensity).toBe("regular");
    expect(layout.toolbarWrap).toBe(false);
    expect(layout.toolbarMetrics.size).toBe(44);
    expect(layout.showQueueSource).toBe(true);
    expect(layout.queueSourceOnOwnRow).toBe(false);
    expect(layout.queueLayout).toBe("side-pane");
    expect(layout.compactLyricsControls).toBe(false);
    expect(layout.popoverFullWidthClamped).toBe(false);
  });

  it("wraps and scales the toolbar on half-screen viewports", () => {
    const halfWide = computePlayerViewportLayout(800, 820);
    expect(halfWide.toolbarDensity).toBe("compact");
    expect(halfWide.toolbarWrap).toBe(true);
    expect(halfWide.toolbarMetrics.size).toBe(38);
    expect(halfWide.queueLayout).toBe("split");
    expect(halfWide.showQueueSource).toBe(true);
    expect(halfWide.queueSourceOnOwnRow).toBe(false);
  });

  it("uses tight wrapped toolbar, stacked queue, and clamped popovers on narrow viewports", () => {
    const narrow = computePlayerViewportLayout(420, 760);
    expect(narrow.toolbarDensity).toBe("tight");
    expect(narrow.toolbarWrap).toBe(true);
    expect(narrow.toolbarMetrics.size).toBe(34);
    expect(narrow.queueSourceOnOwnRow).toBe(true);
    expect(narrow.queueLayout).toBe("stacked");
    expect(narrow.compactLyricsControls).toBe(true);
    expect(narrow.popoverFullWidthClamped).toBe(true);
  });

  it("scales toolbar down and hides non-essential queue source pill on very short viewports", () => {
    const short = computePlayerViewportLayout(1100, 400);
    expect(short.toolbarDensity).toBe("tight");
    expect(short.toolbarWrap).toBe(false);
    expect(short.showQueueSource).toBe(false);
    expect(short.compactLyricsControls).toBe(true);
  });

  it("handles unmeasured 0x0 initial state safely", () => {
    const initial = computePlayerViewportLayout(0, 0);
    expect(initial.toolbarDensity).toBe("regular");
    expect(initial.toolbarWrap).toBe(false);
    expect(initial.toolbarMetrics).toEqual(getToolbarButtonMetrics("regular"));
  });
});

describe("computeNowPlayingLayout", () => {
  it("gives spacious artwork and lg transport on full viewport", () => {
    const layout = computeNowPlayingLayout(760, 780);
    expect(layout.density).toBe("regular");
    expect(layout.transportSize).toBe("lg");
    expect(layout.showArtwork).toBe(true);
    expect(layout.artSize).toBe(780 - layout.reservedControlsHeight);
    expect(layout.artSize).toBeLessThanOrEqual(PLAYER_MAX_ART);
    expect(layout.scrubberStackedTimes).toBe(false);
    expect(layout.showSecondaryBadges).toBe(true);
  });

  it("caps artwork at PLAYER_MAX_ART on very tall/wide screens", () => {
    const layout = computeNowPlayingLayout(1000, 1100);
    expect(layout.artSize).toBe(PLAYER_MAX_ART);
    expect(layout.showArtwork).toBe(true);
  });

  it("shrinks artwork monotonically as window height decreases and never exceeds available space", () => {
    const heights = [820, 700, 600, 520, 450, 380, 300, 260];
    let prevArt = Infinity;

    for (const h of heights) {
      const layout = computeNowPlayingLayout(640, h);
      expect(layout.artSize).toBeLessThanOrEqual(prevArt);
      if (layout.showArtwork) {
        expect(layout.artSize).toBeGreaterThanOrEqual(PLAYER_MIN_VISIBLE_ART);
        expect(layout.artSize + layout.reservedControlsHeight).toBeLessThanOrEqual(h);
      } else {
        expect(layout.artSize).toBe(0);
      }
      prevArt = layout.artSize;
    }
  });

  it("collapses artwork cleanly on ultra-short windows so transport keeps its full reserved space", () => {
    const ultraShort = computeNowPlayingLayout(800, 220);
    expect(ultraShort.density).toBe("tight");
    expect(ultraShort.transportSize).toBe("sm");
    expect(ultraShort.showArtwork).toBe(false);
    expect(ultraShort.artSize).toBe(0);
    expect(ultraShort.showSecondaryBadges).toBe(false);
  });

  it("reflows seek timestamps and scales transport down on narrow viewports", () => {
    const narrow = computeNowPlayingLayout(340, 680);
    expect(narrow.density).toBe("tight");
    expect(narrow.transportSize).toBe("sm");
    expect(narrow.scrubberStackedTimes).toBe(true);
    expect(narrow.showArtwork).toBe(true);
    expect(narrow.artSize).toBeLessThanOrEqual(340);
  });

  it("switches to controls-only footer when stacked below the queue pane on narrow viewports", () => {
    const stacked = computeNowPlayingLayout(380, 200, { stackedWithQueue: true });
    expect(stacked.showArtwork).toBe(false);
    expect(stacked.artSize).toBe(0);
    expect(stacked.showOfficialVideoSlot).toBe(false);
    expect(stacked.showSecondaryBadges).toBe(false);
    expect(stacked.transportSize).toBe("sm");
  });

  it("never overlaps artwork + controls across full, half, narrow, and short presets", () => {
    const presets = [
      { name: "full", w: 860, h: 760 },
      { name: "half-tall", w: 660, h: 740 },
      { name: "half-short", w: 640, h: 420 },
      { name: "narrow", w: 340, h: 600 },
      { name: "short", w: 900, h: 320 },
      { name: "narrow-short", w: 320, h: 280 },
    ];

    for (const preset of presets) {
      const layout = computeNowPlayingLayout(preset.w, preset.h);
      expect(layout.artSize, `${preset.name} art width`).toBeLessThanOrEqual(preset.w);
      if (layout.showArtwork) {
        expect(
          layout.artSize + layout.reservedControlsHeight,
          `${preset.name} vertical budget`,
        ).toBeLessThanOrEqual(preset.h);
      }
    }
  });

  it("returns safe default art size before ResizeObserver measures", () => {
    const unmeasured = computeNowPlayingLayout(0, 0);
    expect(unmeasured.showArtwork).toBe(true);
    expect(unmeasured.artSize).toBe(PLAYER_DEFAULT_ART);
    expect(unmeasured.videoStageWidth).toBe(0);
  });

  it("caps the 16:9 video stage by height so transport never clips at short window heights", () => {
    // Non-fullscreen window heights where beta7.20 clipped the transport:
    // stage height + video slot + reserved controls must fit the column height.
    const slotByDensity = { regular: 52, compact: 42, tight: 38 } as const;
    for (const h of [560, 620, 700, 760, 860, 1000]) {
      const layout = computeNowPlayingLayout(1600, h);
      const stageHeight = layout.videoStageWidth * (9 / 16);
      expect(layout.videoStageWidth, `width at h=${h}`).toBeGreaterThan(0);
      expect(layout.videoStageWidth, `width cap at h=${h}`).toBeLessThanOrEqual(1600);
      expect(
        stageHeight + slotByDensity[layout.density] + layout.reservedControlsHeight,
        `vertical budget at h=${h}`,
      ).toBeLessThanOrEqual(h);
    }
    // Fullscreen 1080p-class column keeps a large stage (beta7.20 retest was ~1055px).
    const full = computeNowPlayingLayout(1920, 1000);
    expect(full.videoStageWidth).toBeGreaterThanOrEqual(1000);
  });
});

describe("computeSlidStage", () => {
  it("floats a recognizable cover beside a full-size video on a wide TV column", () => {
    const slid = computeSlidStage(1500, 578);
    expect(slid).not.toBeNull();
    expect(slid?.coverSize).toBe(450);
    expect(slid?.videoWidth).toBe(1018);
    expect(slid?.rowWidth).toBe(1500);
    // Neither piece overflows the stage space the centered video already fits.
    expect(slid!.coverSize).toBeLessThanOrEqual(578);
    expect((slid!.videoWidth * 9) / 16).toBeLessThanOrEqual(578);
    expect(slid!.rowWidth).toBeLessThanOrEqual(1500);
  });

  it("keeps the cover at 30% of the width and the video height-capped on a smaller wide window", () => {
    const slid = computeSlidStage(900, 428);
    expect(slid?.coverSize).toBe(270);
    expect(slid?.videoWidth).toBe(598);
    expect(slid?.rowWidth).toBe(900);
    expect(slid!.coverSize + VIDEO_SLID_GAP + slid!.videoWidth).toBe(slid!.rowWidth);
  });

  it("refuses below the column-width breakpoint so narrow windows stay centered", () => {
    expect(computeSlidStage(VIDEO_SLID_MIN_COLUMN_WIDTH - 1, 600)).toBeNull();
    expect(computeSlidStage(700, 950)).toBeNull();
  });

  it("refuses when the stage space is too short for a recognizable cover or a real video", () => {
    expect(computeSlidStage(1500, 199)).toBeNull();
    // Height-capped video would shrink under the minimum width.
    expect(computeSlidStage(1500, 210)).toBeNull();
  });
});

describe("computeNowPlayingLayout slid arrangement", () => {
  it("slides when she prefers it and the column has room", () => {
    const layout = computeNowPlayingLayout(1500, 950, { videoSlidPreferred: true });
    expect(layout.videoStageArrangement).toBe("slid");
    expect(layout.slidCoverSize).toBe(450);
    expect(layout.slidVideoWidth).toBe(1018);
    expect(layout.slidRowWidth).toBe(1500);
  });

  it("stays centered when the preference is off, unset, or the window is narrow", () => {
    const off = computeNowPlayingLayout(1500, 950, { videoSlidPreferred: false });
    expect(off.videoStageArrangement).toBe("centered");
    expect(off.slidRowWidth).toBe(0);

    const unset = computeNowPlayingLayout(1500, 950);
    expect(unset.videoStageArrangement).toBe("centered");

    const narrow = computeNowPlayingLayout(700, 950, { videoSlidPreferred: true });
    expect(narrow.videoStageArrangement).toBe("centered");
    expect(narrow.slidCoverSize).toBe(0);
  });

  it("stays centered when unmeasured or stacked with the queue", () => {
    expect(computeNowPlayingLayout(0, 0, { videoSlidPreferred: true }).videoStageArrangement).toBe("centered");
    expect(
      computeNowPlayingLayout(1500, 950, { videoSlidPreferred: true, stackedWithQueue: true }).videoStageArrangement,
    ).toBe("centered");
  });
});
