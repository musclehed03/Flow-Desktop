import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SQUIGGLY_SEEK, SquigglyCanvas } from "./SquigglyCanvas";

/**
 * Defect J loop-rate evidence: the wavy seek bar used to draw on every
 * animation frame for the whole playback (120 draws per simulated 2 s
 * below). Each draw forces a whole-window composite on
 * software-rendered WebKitGTK, so the loop is capped at ~30 draws/s and
 * draws nothing at all while suspended (chrome hidden over fullscreen
 * video).
 */
it("caps wavy-bar draws at ~30/s and draws nothing while suspended (Defect J)", async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  let draws = 0;
  const ctx = {
    clearRect: () => {
      draws += 1;
    },
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    setTransform: vi.fn(),
  };
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  const pending: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const drive = async (frames: number, startMs: number) => {
    for (let i = 0; i < frames; i += 1) {
      const callbacks = pending.splice(0, pending.length);
      for (const callback of callbacks) {
        await act(async () => callback(startMs + i * 16.7));
      }
    }
  };
  try {
    await act(async () =>
      root.render(
        createElement(SquigglyCanvas, {
          ratio: 0.5,
          readRatio: () => 0.5,
          playing: true,
          pressed: false,
          look: SQUIGGLY_SEEK,
        }),
      ),
    );
    const baseline = draws; // the layout pass draws one static frame
    await drive(120, 0); // two simulated seconds at 60fps
    const activeDraws = draws - baseline;
    expect(activeDraws).toBeGreaterThanOrEqual(20); // still animating
    expect(activeDraws).toBeLessThanOrEqual(50); // ~30/s cap, not 120

    await act(async () =>
      root.render(
        createElement(SquigglyCanvas, {
          ratio: 0.5,
          readRatio: () => 0.5,
          playing: true,
          pressed: false,
          suspended: true,
          look: SQUIGGLY_SEEK,
        }),
      ),
    );
    const beforeSuspended = draws;
    await drive(120, 3000);
    expect(draws).toBe(beforeSuspended); // zero draws while suspended
  } finally {
    await act(async () => root.unmount());
    host.remove();
    context.mockRestore();
    vi.unstubAllGlobals();
  }
});
