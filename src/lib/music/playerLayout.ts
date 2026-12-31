/**
 * Responsive layout solver for the full music player across full, half, narrow,
 * and short desktop window sizes.
 *
 * Pure functions so every viewport class and edge case can be unit-tested
 * without DOM layout engines.
 */

export type PlayerDensity = "regular" | "compact" | "tight";
export type ToolbarDensity = "regular" | "compact" | "tight";
export type TransportSize = "lg" | "md" | "sm";
export type QueueLayoutMode = "side-pane" | "split" | "stacked";
/**
 * Official-video stage arrangement: "centered" is today's video inset over the
 * blurred backdrop; "slid" floats the sharp album cover beside the video
 * (cover left, video nudged right) over the same untouched backdrop.
 */
export type VideoStageArrangement = "centered" | "slid";

export interface ToolbarButtonMetrics {
  size: number;
  pressed: number;
  givingWay: number;
  round: number;
  pressedCorner: number;
}

export interface PlayerViewportLayout {
  toolbarDensity: ToolbarDensity;
  toolbarWrap: boolean;
  toolbarMetrics: ToolbarButtonMetrics;
  showQueueSource: boolean;
  queueSourceOnOwnRow: boolean;
  queueLayout: QueueLayoutMode;
  compactLyricsControls: boolean;
  popoverFullWidthClamped: boolean;
  mainPaddingClass: string;
  toolbarPaddingClass: string;
}

export interface NowPlayingLayoutOptions {
  /** True when sharing horizontal space with a side-by-side queue pane. */
  compact?: boolean;
  /** True when stacked below a queue pane on a narrow window (controls-only footer). */
  stackedWithQueue?: boolean;
  /** Her persisted stage-arrangement choice; geometry still decides if the slid pair fits. */
  videoSlidPreferred?: boolean;
}

export interface NowPlayingLayout {
  density: PlayerDensity;
  transportSize: TransportSize;
  /** Square artwork size in px (0 when hidden in ultra-short or stacked-with-queue layouts). */
  artSize: number;
  showArtwork: boolean;
  /** Vertical space reserved for official-video slot, metadata, seek bar, and transport. */
  reservedControlsHeight: number;
  /** Reflow elapsed/remaining timestamps under the seek bar on narrow widths. */
  scrubberStackedTimes: boolean;
  /** Hide secondary quality/source badges only on ultra-short heights to protect transport space. */
  showSecondaryBadges: boolean;
  /** Hide the official-video slot only when stacked below queue on narrow screens. */
  showOfficialVideoSlot: boolean;
  /**
   * Width for the 16:9 official-video stage, capped by measured column height so the
   * stage + video slot + reserved controls always fit without clipping the transport.
   * 0 when the column size is unmeasured (caller falls back to CSS sizing).
   */
  videoStageWidth: number;
  /** Effective stage arrangement once the preference meets the geometry. */
  videoStageArrangement: VideoStageArrangement;
  /** Sharp cover size (square px) in the slid arrangement; 0 when centered. */
  slidCoverSize: number;
  /** Video width in the slid arrangement; 0 when centered. */
  slidVideoWidth: number;
  /** Cover + gap + video in the slid arrangement — the width the controls span. 0 when centered. */
  slidRowWidth: number;
}

/** Vertical space the official-video slot (pill + margins) occupies per density. */
const VIDEO_SLOT_HEIGHT: Record<PlayerDensity, number> = {
  regular: 52,
  compact: 42,
  tight: 38,
};

/**
 * 16:9 stage width that fits `height` once the video slot and reserved controls are
 * paid for. Never wider than the column, never negative.
 */
export function computeVideoStageWidth(width: number, height: number, density: PlayerDensity, reservedControlsHeight: number): number {
  const availableHeight = Math.max(0, height - reservedControlsHeight - VIDEO_SLOT_HEIGHT[density]);
  return Math.max(0, Math.floor(Math.min(width, availableHeight * (16 / 9))));
}

/** Horizontal breathing room between the slid cover and the video. */
export const VIDEO_SLID_GAP = 32;
/** Below this column width the slid pair would crush the cover or the video — stay centered. */
export const VIDEO_SLID_MIN_COLUMN_WIDTH = 900;
/** The cover must stay big enough to recognize the album at a glance. */
const VIDEO_SLID_MIN_COVER = 200;
/** The video must stay a real viewing window, not a thumbnail. */
const VIDEO_SLID_MIN_VIDEO_WIDTH = 400;

export interface SlidStageGeometry {
  coverSize: number;
  videoWidth: number;
  rowWidth: number;
}

/**
 * Geometry for the slid arrangement inside the same stage space the centered
 * video already fits: the cover takes up to 30% of the column width (never
 * taller than the stage space), the video keeps its height-capped 16:9 size
 * in what remains. Returns null when either piece would fall below its
 * readable minimum — the caller falls back to the centered stage.
 */
export function computeSlidStage(width: number, availableHeight: number): SlidStageGeometry | null {
  const safeW = Math.max(0, width);
  const safeH = Math.max(0, availableHeight);
  if (safeW < VIDEO_SLID_MIN_COLUMN_WIDTH || safeH < VIDEO_SLID_MIN_COVER) return null;
  const coverSize = Math.floor(Math.min(safeH, safeW * 0.3));
  const videoWidth = Math.floor(Math.min(safeH * (16 / 9), safeW - coverSize - VIDEO_SLID_GAP));
  if (coverSize < VIDEO_SLID_MIN_COVER || videoWidth < VIDEO_SLID_MIN_VIDEO_WIDTH) return null;
  return { coverSize, videoWidth, rowWidth: coverSize + VIDEO_SLID_GAP + videoWidth };
}

export const PLAYER_MAX_ART = 520;
export const PLAYER_MIN_VISIBLE_ART = 48;
export const PLAYER_DEFAULT_ART = 240;

const TOOLBAR_METRICS: Record<ToolbarDensity, ToolbarButtonMetrics> = {
  regular: { size: 44, pressed: 56, givingWay: 40, round: 22, pressedCorner: 14 },
  compact: { size: 38, pressed: 46, givingWay: 34, round: 19, pressedCorner: 12 },
  tight: { size: 34, pressed: 40, givingWay: 30, round: 17, pressedCorner: 10 },
};

const RESERVED_CONTROLS_HEIGHT: Record<PlayerDensity, number> = {
  regular: 320,
  compact: 248,
  tight: 196,
};

const TRANSPORT_ORDER: Record<TransportSize, number> = { sm: 0, md: 1, lg: 2 };

function minTransportSize(a: TransportSize, b: TransportSize): TransportSize {
  return TRANSPORT_ORDER[a] <= TRANSPORT_ORDER[b] ? a : b;
}

export function getToolbarButtonMetrics(density: ToolbarDensity): ToolbarButtonMetrics {
  return TOOLBAR_METRICS[density];
}

/**
 * Computes top-level full-player layout flags from the player surface size.
 */
export function computePlayerViewportLayout(width: number, height: number): PlayerViewportLayout {
  const safeW = Math.max(0, width);
  const safeH = Math.max(0, height);
  const measured = safeW > 0 && safeH > 0;

  let toolbarDensity: ToolbarDensity = "regular";
  if (measured && (safeW < 520 || safeH < 480)) {
    toolbarDensity = "tight";
  } else if (measured && (safeW < 920 || safeH < 600)) {
    toolbarDensity = "compact";
  }

  const toolbarWrap = measured ? safeW < 920 : false;
  const showQueueSource = !measured || safeH >= 420;
  const queueSourceOnOwnRow = measured && safeW < 680;

  let queueLayout: QueueLayoutMode = "side-pane";
  if (measured && safeW < 760) {
    queueLayout = "stacked";
  } else if (measured && safeW < 1100) {
    queueLayout = "split";
  }

  const compactLyricsControls = measured && (safeW < 520 || safeH < 520);
  const popoverFullWidthClamped = measured && safeW < 520;

  const toolbarPaddingClass =
    toolbarDensity === "tight"
      ? "px-3 py-2"
      : toolbarDensity === "compact"
        ? "px-4 py-3"
        : "px-6 py-4";

  const mainPaddingClass =
    toolbarDensity === "tight"
      ? "gap-3 px-3 pb-3 pt-1"
      : toolbarDensity === "compact"
        ? "gap-5 px-5 pb-5 pt-2"
        : "gap-8 px-8 pb-8 pt-2";

  return {
    toolbarDensity,
    toolbarWrap,
    toolbarMetrics: TOOLBAR_METRICS[toolbarDensity],
    showQueueSource,
    queueSourceOnOwnRow,
    queueLayout,
    compactLyricsControls,
    popoverFullWidthClamped,
    mainPaddingClass,
    toolbarPaddingClass,
  };
}

/**
 * Computes the NowPlayingColumn layout so artwork shrinks with available height
 * and the transport + seek controls always remain fully visible in reserved space.
 */
export function computeNowPlayingLayout(
  width: number,
  height: number,
  options: NowPlayingLayoutOptions = {},
): NowPlayingLayout {
  const { compact = false, stackedWithQueue = false } = options;
  const safeW = Math.max(0, width);
  const safeH = Math.max(0, height);
  const hasWidth = safeW > 0;
  const hasHeight = safeH > 0;

  if (stackedWithQueue) {
    const transportSize: TransportSize = hasWidth && safeW < 420 ? "sm" : "md";
    return {
      density: "tight",
      transportSize,
      artSize: 0,
      showArtwork: false,
      reservedControlsHeight: RESERVED_CONTROLS_HEIGHT.tight,
      scrubberStackedTimes: hasWidth && safeW < 360,
      showSecondaryBadges: false,
      showOfficialVideoSlot: false,
      videoStageWidth: 0,
      videoStageArrangement: "centered",
      slidCoverSize: 0,
      slidVideoWidth: 0,
      slidRowWidth: 0,
    };
  }

  let density: PlayerDensity = "regular";
  if ((hasHeight && safeH < 460) || (hasWidth && safeW < 380)) {
    density = "tight";
  } else if (compact || (hasHeight && safeH < 640) || (hasWidth && safeW < 520)) {
    density = "compact";
  }

  // Pick transport size that fits both vertically and horizontally.
  let verticalTransport: TransportSize = "lg";
  if (hasHeight && safeH < 460) verticalTransport = "sm";
  else if (hasHeight && safeH < 600) verticalTransport = "md";

  let horizontalTransport: TransportSize = "lg";
  if (hasWidth && safeW < 420) horizontalTransport = "sm";
  else if (hasWidth && safeW < 500) horizontalTransport = "md";

  const transportSize = minTransportSize(verticalTransport, horizontalTransport);
  const reservedControlsHeight = RESERVED_CONTROLS_HEIGHT[density];
  const scrubberStackedTimes = hasWidth && safeW < 360;
  const showSecondaryBadges = !hasHeight || safeH >= 340;

  if (!hasWidth || !hasHeight) {
    return {
      density,
      transportSize,
      artSize: PLAYER_DEFAULT_ART,
      showArtwork: true,
      reservedControlsHeight,
      scrubberStackedTimes,
      showSecondaryBadges,
      showOfficialVideoSlot: true,
      videoStageWidth: 0,
      videoStageArrangement: "centered",
      slidCoverSize: 0,
      slidVideoWidth: 0,
      slidRowWidth: 0,
    };
  }

  const availableHeightForArt = Math.max(0, safeH - reservedControlsHeight);
  const rawArt = Math.min(PLAYER_MAX_ART, availableHeightForArt, safeW);
  const showArtwork = rawArt >= PLAYER_MIN_VISIBLE_ART;
  const artSize = showArtwork ? Math.floor(rawArt) : 0;

  const availableStageHeight = Math.max(0, safeH - reservedControlsHeight - VIDEO_SLOT_HEIGHT[density]);
  const slid = options.videoSlidPreferred ? computeSlidStage(safeW, availableStageHeight) : null;

  return {
    density,
    transportSize,
    artSize,
    showArtwork,
    reservedControlsHeight,
    scrubberStackedTimes,
    showSecondaryBadges,
    showOfficialVideoSlot: true,
    videoStageWidth: computeVideoStageWidth(safeW, safeH, density, reservedControlsHeight),
    videoStageArrangement: slid ? "slid" : "centered",
    slidCoverSize: slid?.coverSize ?? 0,
    slidVideoWidth: slid?.videoWidth ?? 0,
    slidRowWidth: slid?.rowWidth ?? 0,
  };
}
