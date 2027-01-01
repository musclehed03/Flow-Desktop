import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Sidebar } from "./Sidebar";
import { SETTINGS } from "../../lib/settings/schema";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { useSubscriptionStore } from "../../store/useSubscriptionStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

function renderSidebar(showShorts: boolean, showMusic = true) {
  useAppSettingsStore.setState({
    values: {
      ...useAppSettingsStore.getState().values,
      [SETTINGS.SHORTS_CONTENT_ENABLED]: String(showShorts),
      [SETTINGS.MUSIC_CONTENT_ENABLED]: String(showMusic),
    },
  });
  act(() => {
    root.render(createElement(MemoryRouter, null, createElement(Sidebar, { mode: "overlay" })));
  });
  return Array.from(host.querySelectorAll("a")).map((link) => link.getAttribute("href"));
}

describe("Sidebar", () => {
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("links to Saved Shorts only while Shorts show", () => {
    expect(renderSidebar(true)).toContain("/saved-shorts");
    expect(renderSidebar(false)).not.toContain("/saved-shorts");
  });

  it("links to Music and Albums only while Show Music is on", () => {
    expect(renderSidebar(true, true)).toEqual(expect.arrayContaining(["/music", "/albums"]));
    const links = renderSidebar(true, false);
    expect(links).not.toContain("/music");
    expect(links).not.toContain("/albums");
  });

  it("gives the open side menu its own nested-width Deviant Pink rail, not the thin native bar", () => {
    useAppSettingsStore.setState({
      values: {
        ...useAppSettingsStore.getState().values,
        [SETTINGS.SHOW_SCROLLBARS]: "true",
        [SETTINGS.SCROLLBAR_STYLE]: "deviant-pink",
        [SETTINGS.SCROLLBAR_WIDTH]: "50",
        [SETTINGS.SCROLLBAR_NESTED_WIDTH]: "34",
      },
    });
    act(() => {
      root.render(createElement(MemoryRouter, null, createElement(Sidebar, { mode: "overlay" })));
    });

    const menu = host.querySelector<HTMLElement>("#sidebar-nav-scroll-overlay");
    expect(menu).not.toBeNull();
    expect(menu?.classList.contains("deviant-scrollbar-managed")).toBe(true);

    const rail = menu?.parentElement?.querySelector<HTMLElement>('[data-deviant-scrollbar="vertical"]');
    expect(rail).not.toBeNull();
    expect(rail?.style.width).toBe("34px");
    expect(rail?.querySelector('[data-scrollbar-arrow="up"]')).not.toBeNull();
    expect(rail?.querySelector('[data-scrollbar-arrow="down"]')).not.toBeNull();

    // The aside grows by the rail's width so the 240 px menu itself never narrows.
    const aside = host.querySelector("aside");
    expect(aside?.dataset.hasRail).toBe("true");
    expect(aside?.style.width).toBe("calc(240px + var(--dd-scrollbar-nested-width, 30px))");
  });

  it("lists the groups as a tree once its setting is on, and picks one", () => {
    useSubscriptionStore.setState({
      subscriptionGroupsLoaded: true,
      subscriptionGroups: [
        { name: "Science", channelIds: [], sortOrder: 0 },
        { name: "Physics", channelIds: [], sortOrder: 1, parent: "Science" },
      ],
    });
    renderSidebar(true);
    expect(host.textContent).not.toContain("Science");

    act(() => useAppSettingsStore.setState({ values: { ...useAppSettingsStore.getState().values, [SETTINGS.SUBS_SIDEBAR_GROUPS]: "true" } }));
    expect(host.textContent).toContain("Science");
    expect(host.textContent).not.toContain("Physics");

    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Show the groups in Science"]')!.click());
    const physics = [...host.querySelectorAll("a")].find((link) => link.textContent === "Physics")!;
    act(() => physics.click());
    expect(useAppSettingsStore.getState().values[SETTINGS.SUBS_SELECTED_GROUP]).toBe("Physics");
  });
});
