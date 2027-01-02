import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SaveSearchButton, SaveSearchIconButton } from "./SaveSearchButton";
import { getString } from "../../lib/i18n/index";
import { DEFAULT_SEARCH_FILTER_STATE, type SearchFilterState } from "../../lib/searchFilterState";
import { useSavedSearchesStore } from "../../store/useSavedSearchesStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const narrowed: SearchFilterState = { ...DEFAULT_SEARCH_FILTER_STATE, category: "videos" };

let host: HTMLDivElement;
let root: Root;

function render(node: React.ReactNode) {
  act(() => {
    root.render(node);
  });
}

function theButton(): HTMLButtonElement {
  return host.querySelector("button")!;
}

describe("SaveSearchButton", () => {
  beforeEach(() => {
    localStorage.clear();
    useSavedSearchesStore.getState().clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("saves the search on screen with its filters, and unsaves on a second click", () => {
    render(createElement(SaveSearchButton, { query: "abs workout", filters: narrowed }));
    expect(theButton().textContent).toContain(getString("search_save"));
    expect(theButton().getAttribute("aria-pressed")).toBe("false");

    act(() => theButton().click());
    expect(useSavedSearchesStore.getState().entries).toMatchObject([{ query: "abs workout", filters: narrowed }]);
    expect(theButton().textContent).toContain(getString("search_saved"));
    expect(theButton().getAttribute("aria-pressed")).toBe("true");

    act(() => theButton().click());
    expect(useSavedSearchesStore.getState().entries).toEqual([]);
    expect(theButton().textContent).toContain(getString("search_save"));
  });

  it("starts out showing Saved when the search is already saved", () => {
    useSavedSearchesStore.getState().save("abs workout", narrowed);
    render(createElement(SaveSearchButton, { query: "abs workout", filters: narrowed }));
    expect(theButton().textContent).toContain(getString("search_saved"));
  });
});

describe("SaveSearchIconButton (history rows)", () => {
  beforeEach(() => {
    localStorage.clear();
    useSavedSearchesStore.getState().clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("saves a history entry's words and filters, then removes the save", () => {
    render(createElement(SaveSearchIconButton, { query: "lofi", filters: narrowed }));
    expect(theButton().getAttribute("aria-label")).toBe(getString("search_save"));

    act(() => theButton().click());
    expect(useSavedSearchesStore.getState().find("lofi", narrowed)).toBeDefined();
    expect(theButton().getAttribute("aria-label")).toBe(getString("search_saved_remove"));
    expect(theButton().getAttribute("aria-pressed")).toBe("true");

    act(() => theButton().click());
    expect(useSavedSearchesStore.getState().entries).toEqual([]);
  });
});
