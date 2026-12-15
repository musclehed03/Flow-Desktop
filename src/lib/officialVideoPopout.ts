export const POPOUT_DEFAULT = { width: 480, height: 270, margin: 24 } as const;
export const POPOUT_MIN = { width: 320, height: 180 } as const;
export const DISSOLVE_MS = 625; // Sonja: 0.5–0.75s
export interface Rect { x: number; y: number; width: number; height: number }
export type Edge = "n"|"s"|"e"|"w"|"ne"|"nw"|"se"|"sw";
/** Always same place/size on select: bottom-right, easily seen, covers little. */
export function defaultPopoutRect(vw: number, vh: number): Rect {
  const width = Math.min(POPOUT_DEFAULT.width, Math.max(POPOUT_MIN.width, vw - POPOUT_DEFAULT.margin * 2));
  const height = Math.round(width * 9 / 16);
  return { x: Math.max(0, vw - width - POPOUT_DEFAULT.margin), y: Math.max(0, vh - height - POPOUT_DEFAULT.margin), width, height };
}
export function resizePopout(r: Rect, edge: Edge, dx: number, dy: number, vw: number, vh: number): Rect {
  let { x, y, width, height } = r;
  if (edge.includes("e")) width += dx;
  if (edge.includes("s")) height += dy;
  if (edge.includes("w")) { width -= dx; x += dx; }
  if (edge.includes("n")) { height -= dy; y += dy; }
  width = Math.min(vw, Math.max(POPOUT_MIN.width, width));
  height = Math.min(vh, Math.max(POPOUT_MIN.height, height));
  x = Math.min(Math.max(0, x), Math.max(0, vw - width));
  y = Math.min(Math.max(0, y), Math.max(0, vh - height));
  return { x, y, width, height };
}
/** Close enough to full screen snaps into it. */
export const shouldSnapFullscreen = (r: Rect, vw: number, vh: number) => r.width >= vw * 0.92 || r.height >= vh * 0.92;
