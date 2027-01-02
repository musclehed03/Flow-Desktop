import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/deepFlow", () => ({ deepFlowAllowsHistory: () => true }));
vi.mock("../../lib/recap/recapQueue", () => ({ recapSearch: vi.fn(), recapQueriesCleared: vi.fn() }));
vi.mock("../../lib/useMusicMoods", () => ({ useMusicMoods: () => ({ groups: [], loading: false, error: null, reload: vi.fn() }) }));

import { SearchHome } from "./SearchHome";
import { getString } from "../../lib/i18n/index";
import { DEFAULT_SEARCH_FILTER_STATE, type SearchFilterState } from "../../lib/searchFilterState";
import { useSavedSearchesStore } from "../../store/useSavedSearchesStore";
import { useSearchHistoryStore } from "../../store/useSearchHistoryStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const narrowed: SearchFilterState = { ...DEFAULT_SEARCH_FILTER_STATE, category: "videos" };

let host: HTMLDivElement;
let root: Root;

function render() {
  act(() => {
    root.render(createElement(MemoryRouter, { initialEntries: ["/search"] }, createElement(SearchHome)));
  });
}

describe("SearchHome saved searches", () => {
  beforeEach(() => {
    localStorage.clear();
    useSavedSearchesStore.getState().clear();
    useSearchHistoryStore.getState().clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("puts a save button on a recent search, and saving it lands it in Saved searches above", () => {
    const history = useSearchHistoryStore.getState();
    history.record("abs workout");
    history.rememberFilters("abs workout", narrowed);
    render();

    expect(host.textContent).not.toContain(getString("search_home_saved"));
    const saveButton = [...host.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === getString("search_save"),
    )!;
    expect(saveButton).toBeDefined();

    act(() => saveButton.click());
    expect(useSavedSearchesStore.getState().find("abs workout", narrowed)).toBeDefined();
    expect(saveButton.getAttribute("aria-label")).toBe(getString("search_saved_remove"));

    const text = host.textContent ?? "";
    expect(text.indexOf(getString("search_home_saved"))).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(getString("search_home_saved"))).toBeLessThan(text.indexOf(getString("search_home_recent")));
  });
});
