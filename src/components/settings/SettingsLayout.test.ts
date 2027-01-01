import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SettingsLayout, type SettingsTab } from "./SettingsLayout";
import { useSettingsSearchStore } from "../../store/useSettingsSearchStore";
import { SETTINGS } from "../../lib/settings/schema";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { getString } from "../../lib/i18n/index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const renderSettingsLayout = () => {
  root.render(
    createElement(
      MemoryRouter,
      { initialEntries: ["/settings"] },
      createElement(SettingsLayout, {
        children: (tab: SettingsTab) => createElement("div", null, `Tab: ${tab}`),
      }),
    ),
  );
};

describe("SettingsLayout", () => {
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    useSettingsSearchStore.getState().clearQuery();
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    useSettingsSearchStore.getState().clearQuery();
  });

  it("gives the side nav its own nested-width Deviant Pink rail, not the thin native bar", () => {
    const originalValues = useAppSettingsStore.getState().values;
    useAppSettingsStore.setState({
      values: {
        ...originalValues,
        [SETTINGS.SHOW_SCROLLBARS]: "true",
        [SETTINGS.SCROLLBAR_STYLE]: "deviant-pink",
        [SETTINGS.SCROLLBAR_WIDTH]: "50",
        [SETTINGS.SCROLLBAR_NESTED_WIDTH]: "34",
      },
    });
    try {
      act(() => {
        renderSettingsLayout();
      });

      const nav = host.querySelector("nav");
      expect(nav?.id).toBe("settings-nav-pane");
      expect(nav?.classList.contains("deviant-scrollbar-managed")).toBe(true);

      // The rail is the nav's flex sibling inside the wrapper, sized by the nested setting.
      const navRail = nav?.parentElement?.querySelector<HTMLElement>('[data-deviant-scrollbar="vertical"]');
      expect(navRail).not.toBeNull();
      expect(navRail?.style.width).toBe("34px");
      // Finger-sized arrow buttons come with the rail (the thumb renders once the pane overflows).
      expect(navRail?.querySelector('[data-scrollbar-arrow="up"]')).not.toBeNull();
      expect(navRail?.querySelector('[data-scrollbar-arrow="down"]')).not.toBeNull();

      // The content pane keeps the main-width rail — two sizes, one settings family.
      const rails = Array.from(host.querySelectorAll<HTMLElement>('[data-deviant-scrollbar="vertical"]'));
      expect(rails.map((rail) => rail.style.width).sort()).toEqual(["34px", "50px"]);
    } finally {
      useAppSettingsStore.setState({ values: originalValues });
    }
  });

  it("does not render duplicate search input in the sidebar navigation", () => {
    act(() => {
      renderSettingsLayout();
    });

    const nav = host.querySelector("nav");
    expect(nav).not.toBeNull();
    // Verify there is no input element inside nav
    expect(nav?.querySelector("input")).toBeNull();
    // Default child content renders
    expect(host.textContent).toContain("Tab: appearance");
  });

  it("renders search results when query is present in useSettingsSearchStore", async () => {
    act(() => {
      renderSettingsLayout();
    });

    act(() => {
      useSettingsSearchStore.getState().setQuery("theme");
    });

    // Wait for debounce (120ms) inside act
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });

    // Results view should show matching settings (e.g. Theme variant / Appearance)
    expect(host.textContent).toContain("Theme variant");
  });

  it("opens an Extensions result on the Extensions page, naming its row", async () => {
    const ExtensionsMarker = () => {
      const state = useLocation().state as { settingTitle?: string[] } | null;
      return createElement("div", null, `Extensions page: ${state?.settingTitle?.join(" | ") ?? ""}`);
    };
    act(() => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/settings"] },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/settings",
              element: createElement(SettingsLayout, { children: (tab: SettingsTab) => createElement("div", null, `Tab: ${tab}`) }),
            }),
            createElement(Route, { path: "/sponsorblock", element: createElement(ExtensionsMarker) }),
          ),
        ),
      );
    });
    act(() => {
      useSettingsSearchStore.getState().setQuery("dearrow");
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });

    const result = Array.from(host.querySelectorAll("li button")).find((button) =>
      button.textContent?.startsWith(getString("extensions_de_arrow_thumbnails_only")),
    );
    expect(result?.textContent).toContain(`${getString("extensions")} › ${getString("extensions_de_arrow")}`);
    act(() => {
      result?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // The DeArrow switch comes second, for when DeArrow is off and the row isn't there.
    expect(host.textContent).toBe(
      `Extensions page: ${getString("extensions_de_arrow_thumbnails_only")} | ${getString("extensions_de_arrow")}`,
    );
    expect(useSettingsSearchStore.getState().query).toBe("");
  });

  it("opens the switch that reveals a hidden result, also on another page (#1083)", async () => {
    Element.prototype.scrollIntoView = () => {};
    // Each page shows only its switches, as with default settings.
    const rows: Partial<Record<SettingsTab, string[]>> = {
      player: ["settings_custom_speed_presets"],
      content: ["settings_titles_enabled"],
    };
    act(() => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/settings"] },
          createElement(SettingsLayout, {
            children: (tab: SettingsTab) =>
              createElement(
                "div",
                null,
                `Tab: ${tab}`,
                ...(rows[tab] ?? []).map((key) =>
                  createElement("div", { key, "data-setting-title": getString(key as never) }, getString(key as never)),
                ),
              ),
          }),
        ),
      );
    });
    const open = async (query: string, title: string) => {
      act(() => useSettingsSearchStore.getState().setQuery(query));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
      });
      const result = Array.from(host.querySelectorAll("li button")).find((button) =>
        button.textContent?.startsWith(getString(title as never)),
      );
      const text = result!.textContent ?? "";
      act(() => result!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
      });
      return text;
    };
    const highlighted = () => host.querySelector(".setting-row-highlight")?.getAttribute("data-setting-title");

    const speed = await open("speed values", "settings_speed_values");
    expect(speed).toContain(`${getString("settings_player")} › ${getString("settings_custom_speed_presets")}`);
    expect(host.textContent).toContain("Tab: player");
    expect(highlighted()).toBe(getString("settings_custom_speed_presets"));

    // Movies & TV's quality rows are on Quality, but its switch is on Content.
    await open("best source automatically", "settings_titles_autoplay");
    expect(host.textContent).toContain("Tab: content");
    expect(highlighted()).toBe(getString("settings_titles_enabled"));
  });

  it("opens every category at the top of the content pane, not where the last one was left", () => {
    act(() => {
      renderSettingsLayout();
    });
    const pane = host.querySelector<HTMLElement>("#settings-content-pane")!;
    // The pane is one persistent scroller for all categories: leave it partway down,
    // as a long category leaves it, then switch.
    pane.scrollTop = 240;

    const playerTabBtn = Array.from(host.querySelectorAll("nav button")).find((btn) =>
      btn.textContent?.includes(getString("settings_player")),
    );
    act(() => {
      playerTabBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(host.textContent).toContain("Tab: player");
    expect(pane.scrollTop).toBe(0);
  });

  it("starts scrollers nested inside the incoming category at their top too", () => {
    act(() => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/settings"] },
          createElement(SettingsLayout, {
            children: (tab: SettingsTab) =>
              createElement(
                "div",
                null,
                `Tab: ${tab}`,
                createElement("div", {
                  "data-nested-scroller": true,
                  style: { overflowY: "auto" },
                }),
              ),
          }),
        ),
      );
    });
    const pane = host.querySelector<HTMLElement>("#settings-content-pane")!;
    const nested = host.querySelector<HTMLElement>("[data-nested-scroller]")!;
    pane.scrollTop = 300;
    nested.scrollTop = 120;

    const musicTabBtn = Array.from(host.querySelectorAll("nav button")).find((btn) =>
      btn.textContent?.includes(getString("settings_music")),
    );
    act(() => {
      musicTabBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(pane.scrollTop).toBe(0);
    expect(host.querySelector<HTMLElement>("[data-nested-scroller]")?.scrollTop).toBe(0);
  });

  it("clears query when clicking a category tab", () => {
    act(() => {
      renderSettingsLayout();
    });

    act(() => {
      useSettingsSearchStore.getState().setQuery("theme");
    });
    expect(useSettingsSearchStore.getState().query).toBe("theme");

    const playerTabBtn = Array.from(host.querySelectorAll("nav button")).find((btn) =>
      btn.textContent?.includes(getString("settings_player")),
    );
    expect(playerTabBtn).not.toBeUndefined();

    act(() => {
      playerTabBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(useSettingsSearchStore.getState().query).toBe("");
    expect(host.textContent).toContain("Tab: player");
  });

  it("clears search query on unmount", () => {
    act(() => {
      renderSettingsLayout();
    });

    act(() => {
      useSettingsSearchStore.getState().setQuery("font");
    });
    expect(useSettingsSearchStore.getState().query).toBe("font");

    act(() => {
      root.unmount();
    });

    expect(useSettingsSearchStore.getState().query).toBe("");
  });
});
