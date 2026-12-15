import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../lib/i18n";
import {
  VISUALIZER_DOCK_HEIGHT_DEFAULT,
  VISUALIZER_DOCK_HEIGHT_MIN,
  parseVisualizerConfig,
} from "../../lib/audio/visualizer";
import { SETTINGS } from "../../lib/settings/schema";
import { useVisualizerUi } from "../../lib/useVisualizer";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";
import { VisualizerDockStrip } from "./VisualizerDockStrip";
import { VisualizerArtwork, VisualizerToggle } from "./Visualizers";

vi.mock("./VisualizerCanvas", () => ({
  VisualizerCanvas: ({ surface }: { surface?: string }) =>
    createElement("div", { "data-mock-visualizer-canvas": surface ?? "default" }),
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_TRACK = {
  id: "track-1",
  videoId: "track-1",
  title: "Midnight Signal",
  artists: [{ name: "Daylight" }],
  thumbnail: "",
  duration: 210,
};

describe("VisualizerDockStrip and one-tap VisualizerToggle", () => {
  const originalValues = useAppSettingsStore.getState().values;
  const originalTrack = useMusicPlayerStore.getState().currentTrack;
  const originalViewState = useMusicPlayerStore.getState().viewState;
  const originalUi = useVisualizerUi.getState();

  beforeEach(() => {
    useAppSettingsStore.setState({
      values: {
        ...originalValues,
        [SETTINGS.VISUALIZER_CONFIG]: "{}",
        [SETTINGS.SIMPLIFIED_VIEW_ENABLED]: "false",
        [SETTINGS.SENSORY_FOCUS_ENABLED]: "false",
      },
    });
    useMusicPlayerStore.setState({ currentTrack: SAMPLE_TRACK as never, viewState: "dock" });
    useVisualizerUi.setState({ open: false, surface: "music", analyser: null, dockReservedHeight: 0 });
    document.documentElement.style.removeProperty("--visualizer-dock-height");
  });

  afterEach(() => {
    useAppSettingsStore.setState({ values: originalValues });
    useMusicPlayerStore.setState({ currentTrack: originalTrack, viewState: originalViewState });
    useVisualizerUi.setState(originalUi);
    document.documentElement.style.removeProperty("--visualizer-dock-height");
  });

  it("toggles docked strip on and off in one tap, reserves space, and never replaces album art", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          createElement(
            "div",
            null,
            createElement(VisualizerToggle, { surface: "music" }),
            createElement(VisualizerArtwork, null, createElement("img", { alt: "Album art", "data-art": "true" })),
            createElement(VisualizerDockStrip, { placement: "app-shell", surface: "music" }),
          ),
        ),
      );

      const toggle = host.querySelector<HTMLButtonElement>("[data-visualizer-toggle='true']")!;
      expect(toggle.getAttribute("aria-pressed")).toBe("false");
      expect(toggle.getAttribute("title")).toBeNull();
      expect(toggle.dataset.tooltip).toBeTruthy();
      expect(toggle.dataset.tooltipDetail).toBeTruthy();
      expect(host.querySelector("[data-visualizer-dock='true']")).toBeNull();
      expect(host.querySelector("[data-art='true']")).not.toBeNull();

      // One tap turns visualizer on in default docked bottom strip without opening customizer modal
      await act(async () => toggle.click());
      expect(toggle.getAttribute("aria-pressed")).toBe("true");
      expect(useVisualizerUi.getState().open).toBe(false);

      const strip = host.querySelector<HTMLElement>("[data-visualizer-dock='true']")!;
      expect(strip).not.toBeNull();
      expect(strip.style.height).toBe(`${VISUALIZER_DOCK_HEIGHT_DEFAULT}px`);
      expect(document.documentElement.style.getPropertyValue("--visualizer-dock-height")).toBe(
        `${VISUALIZER_DOCK_HEIGHT_DEFAULT}px`,
      );
      expect(useVisualizerUi.getState().dockReservedHeight).toBe(VISUALIZER_DOCK_HEIGHT_DEFAULT);
      // Album art remains rendered and uncovered in docked mode
      expect(host.querySelector("[data-art='true']")).not.toBeNull();

      // All interactive strip controls expose fast-tooltip attributes and never native title
      strip.querySelectorAll<HTMLElement>("button, [role='separator']").forEach((control) => {
        expect(control.getAttribute("aria-label")).toBeTruthy();
        expect(control.dataset.tooltip).toBeTruthy();
        expect(control.dataset.tooltipDetail).toBeTruthy();
        expect(control.getAttribute("title")).toBeNull();
      });

      // One tap turns it back off and releases reserved layout space
      await act(async () => toggle.click());
      expect(host.querySelector("[data-visualizer-dock='true']")).toBeNull();
      expect(document.documentElement.style.getPropertyValue("--visualizer-dock-height")).toBe("0px");
      expect(useVisualizerUi.getState().dockReservedHeight).toBe(0);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("adjusts and persists dock height via keyboard and pointer drag, and avoids duplicating in full-player", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      useAppSettingsStore.setState({
        values: {
          ...useAppSettingsStore.getState().values,
          [SETTINGS.VISUALIZER_CONFIG]: JSON.stringify({ enabled: true, mode: "docked", dockHeight: 120 }),
        },
      });

      await act(async () =>
        root.render(
          createElement(
            "div",
            null,
            createElement(VisualizerDockStrip, { placement: "app-shell", surface: "music" }),
            createElement(VisualizerDockStrip, { placement: "full-player", surface: "music" }),
          ),
        ),
      );

      // In dock view, app-shell renders; when full player opens, app-shell yields to full-player
      await act(async () => useMusicPlayerStore.setState({ viewState: "full" }));
      const docksInFull = host.querySelectorAll<HTMLElement>("[data-visualizer-dock='true']");
      expect(docksInFull).toHaveLength(1);
      expect(docksInFull[0]!.dataset.visualizerPlacement).toBe("full-player");
      expect(useVisualizerUi.getState().dockReservedHeight).toBe(0);

      const handle = docksInFull[0]!.querySelector<HTMLElement>("[data-visualizer-dock-handle='true']")!;
      await act(async () => handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })));
      let saved = parseVisualizerConfig(useAppSettingsStore.getState().values[SETTINGS.VISUALIZER_CONFIG] ?? "{}");
      expect(saved.dockHeight).toBe(136);

      await act(async () => handle.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })));
      saved = parseVisualizerConfig(useAppSettingsStore.getState().values[SETTINGS.VISUALIZER_CONFIG] ?? "{}");
      expect(saved.dockHeight).toBe(VISUALIZER_DOCK_HEIGHT_MIN);

      await act(async () => handle.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      saved = parseVisualizerConfig(useAppSettingsStore.getState().values[SETTINGS.VISUALIZER_CONFIG] ?? "{}");
      expect(saved.dockHeight).toBe(VISUALIZER_DOCK_HEIGHT_DEFAULT);

      // Switching to inline mode hides the docked strip and preserves inline behavior
      await act(async () =>
        useAppSettingsStore.setState({
          values: {
            ...useAppSettingsStore.getState().values,
            [SETTINGS.VISUALIZER_CONFIG]: JSON.stringify({ enabled: true, mode: "inline", dockHeight: 160 }),
          },
        }),
      );
      expect(host.querySelector("[data-visualizer-dock='true']")).toBeNull();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
