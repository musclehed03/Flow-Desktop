import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SETTINGS } from "../../lib/settings/schema";
import { currentEntry } from "../../lib/tabs/tabHistory";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { useTabsStore } from "../../store/useTabsStore";
import { ChannelCard } from "./ChannelCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

function render(tabsOn: boolean) {
  useAppSettingsStore.setState((state) => ({
    values: { ...state.values, [SETTINGS.TABS_ENABLED]: String(tabsOn) },
  }));
  act(() => {
    root.render(
      createElement(
        MemoryRouter,
        null,
        createElement(ChannelCard, { channelId: "UCabc123", name: "Serve Lab", subtitle: "120K subscribers" }),
      ),
    );
  });
}

async function openContextMenu() {
  await act(async () => {
    host.querySelector("[role='button']")!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 5, clientY: 5 }),
    );
  });
}

const menuItem = (label: string) =>
  [...document.querySelectorAll<HTMLElement>("button,[role='menuitem']")].find(
    (element) => element.textContent?.trim() === label,
  );

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useAppSettingsStore.setState(useAppSettingsStore.getInitialState());
  useTabsStore.setState(useTabsStore.getInitialState());
});

describe("ChannelCard context menu", () => {
  it("offers Open in new tab, and choosing it opens the channel in a background tab", async () => {
    render(true);
    const before = useTabsStore.getState().tabs.length;
    await openContextMenu();
    const item = menuItem("Open in new tab");
    expect(item).toBeDefined();
    await act(async () => {
      item!.click();
    });
    const state = useTabsStore.getState();
    expect(state.tabs.length).toBe(before + 1);
    const opened = state.tabs[state.tabs.length - 1]!;
    expect(currentEntry(opened).pathname).toBe("/channel/UCabc123");
  });

  it("keeps Open in new window in the menu", async () => {
    render(true);
    await openContextMenu();
    expect(menuItem("Open in new window")).toBeDefined();
  });

  it("offers no Open in new tab while tabs are off", async () => {
    render(false);
    await openContextMenu();
    expect(menuItem("Open in new tab")).toBeUndefined();
    expect(menuItem("Open in new window")).toBeDefined();
  });
});
