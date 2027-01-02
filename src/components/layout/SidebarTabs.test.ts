import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import strings from "../../lib/i18n/strings.json";
import { getPlural, getString } from "../../lib/i18n/index";
import { createEntry } from "../../lib/tabs/tabHistory";
import { useTabsStore } from "../../store/useTabsStore";
import { SidebarTabs } from "./SidebarTabs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

function seedTabs() {
  useTabsStore.setState({
    tabs: [
      { id: "a", entries: [createEntry("/")], index: 0, stackId: "s1" },
      { id: "b", entries: [createEntry("/feed")], index: 0, stackId: "s1" },
      { id: "c", entries: [createEntry("/music")], index: 0 },
    ],
    activeId: "c",
    playerTabId: null,
    parked: {},
    titles: {},
    closedTabs: [],
    stacks: [{ id: "s1", name: "", color: null, collapsed: false }],
  });
}

function render(collapsed: boolean) {
  act(() => {
    root.render(createElement(MemoryRouter, null, createElement(SidebarTabs, { collapsed })));
  });
}

const headerButton = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.getAttribute("aria-label") === label);

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  seedTabs();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useTabsStore.setState(useTabsStore.getInitialState());
});

describe("SidebarTabs header actions", () => {
  it("shows New tab and Search tabs beside the Tabs heading when expanded", () => {
    render(false);
    expect(host.textContent).toContain("Tabs");
    expect(headerButton("New tab")).toBeDefined();
    expect(headerButton("Search tabs")).toBeDefined();
  });

  it("keeps New tab and Search tabs in the collapsed rail", () => {
    render(true);
    expect(headerButton("New tab")).toBeDefined();
    expect(headerButton("Search tabs")).toBeDefined();
  });

  it("opens a tab from the collapsed rail's New tab button", () => {
    render(true);
    const before = useTabsStore.getState().tabs.length;
    act(() => {
      headerButton("New tab")!.click();
    });
    expect(useTabsStore.getState().tabs.length).toBe(before + 1);
  });
});

describe("tab groups in the rail", () => {
  it("calls an unnamed group a Tab group, never a Stack", () => {
    render(false);
    expect(host.textContent).toContain("Tab group");
    expect(host.textContent).not.toMatch(/\bstack\b/i);
  });

  it("shows the group's own name once it has one", () => {
    useTabsStore.setState({ stacks: [{ id: "s1", name: "Tennis videos", color: null, collapsed: false }] });
    render(false);
    expect(host.textContent).toContain("Tennis videos");
  });
});

describe("tab group wording", () => {
  it("no tabs_* string in the English source says stack any more", () => {
    const offenders = Object.entries(strings as Record<string, string>)
      .filter(([key, value]) => key.startsWith("tabs_") && /\bstack/i.test(value))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("the grouping actions read as tab groups", () => {
    expect(getString("tabs_stack_unnamed")).toBe("Tab group");
    expect(getString("tabs_remove_from_stack")).toBe("Remove from tab group");
    expect(getString("tabs_stack_edit")).toBe("Edit tab group");
    expect(getString("tabs_stack_new_tab")).toBe("New tab in tab group");
    expect(getString("tabs_stack_close")).toBe("Close tab group");
    expect(getString("tabs_stack_close_title")).toBe("Close tab group?");
    expect(getPlural("tabs_stack_selected", 2)).toBe("Group 2 tabs");
  });
});
