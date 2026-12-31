import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import "../../lib/i18n";
import { VisualizerCanvas } from "./VisualizerCanvas";
import { VISUALIZER_DEFAULT } from "../../lib/audio/visualizer";
import { SETTINGS } from "../../lib/settings/schema";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";

const { createVisualizer } = vi.hoisted(() => ({ createVisualizer: vi.fn() }));
vi.mock("butterchurn", () => ({ default: { default: { createVisualizer } } }));
vi.mock("butterchurn-presets", () => ({ default: { getPresets: () => ({ Fixture: {} }) } }));
// Defect J: no analyser node exists until the audio engine's graph is
// built (e.g. a session that goes straight to video). The canvas must
// poll idly in that state, never start the WebGL renderer.
vi.mock("../../lib/audio/musicAudioEngine", () => ({
  musicAudioEngine: { getAnalyser: () => null },
}));

it("never starts MilkDrop or a render loop while there is no signal node (Defect J)", async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const original = useAppSettingsStore.getState().values;
  useAppSettingsStore.setState({
    values: { ...original, [SETTINGS.SAFE_MOTION_ENABLED]: "false" },
  });
  const drawing = {
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
  };
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(drawing as unknown as CanvasRenderingContext2D);
  const pending: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        createElement(VisualizerCanvas, {
          config: { ...VISUALIZER_DEFAULT, enabled: true, family: "feedback" },
        }),
      ),
    );
    // Drain every queued frame with advancing timestamps: a render loop
    // would keep re-queueing rAF callbacks and start the renderer; the
    // no-signal path must go idle (poll via timeout) instead.
    for (let step = 0; step < 12 && pending.length > 0; step += 1) {
      const callbacks = pending.splice(0, pending.length);
      for (const callback of callbacks) {
        await act(async () => callback(step * 100));
      }
    }
    expect(createVisualizer).not.toHaveBeenCalled();
    expect(host.querySelector("canvas")?.dataset.idle).toBe("true");
    expect(host.querySelector("canvas")?.dataset.effectiveFps).toBe("0");
    expect(pending.length).toBe(0);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    context.mockRestore();
    vi.unstubAllGlobals();
    useAppSettingsStore.setState({ values: original });
  }
});
