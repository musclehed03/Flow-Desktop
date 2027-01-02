import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation, type Location } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SavedSearches } from "./SavedSearches";
import { getString } from "../../lib/i18n/index";
import { DEFAULT_SEARCH_FILTER_STATE, type SearchFilterState } from "../../lib/searchFilterState";
import { useSavedSearchesStore } from "../../store/useSavedSearchesStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const narrowed: SearchFilterState = { ...DEFAULT_SEARCH_FILTER_STATE, category: "videos" };

let host: HTMLDivElement;
let root: Root;
let location: Location | null = null;

function LocationProbe() {
  location = useLocation();
  return null;
}

function render() {
  act(() => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/search"] },
        createElement(SavedSearches),
        createElement(LocationProbe),
      ),
    );
  });
}

function buttonWithLabel(label: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === label) as
    | HTMLButtonElement
    | undefined;
}

describe("SavedSearches", () => {
  beforeEach(() => {
    localStorage.clear();
    useSavedSearchesStore.getState().clear();
    location = null;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("renders nothing when nothing is saved", () => {
    render();
    expect(host.textContent).toBe("");
  });

  it("lists saved searches by name, with their words under a renamed one", () => {
    const store = useSavedSearchesStore.getState();
    store.save("abs workout science backed", narrowed);
    const id = store.find("abs workout science backed", narrowed)!.id;
    store.rename(id, "Day's workouts");
    render();
    expect(host.textContent).toContain(getString("search_home_saved"));
    expect(host.textContent).toContain("Day's workouts");
    expect(host.textContent).toContain("abs workout science backed");
  });

  it("runs a saved search with its saved filters when its row is clicked", () => {
    useSavedSearchesStore.getState().save("abs workout", narrowed);
    render();
    const row = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("abs workout"))!;
    act(() => row.click());
    expect(location?.pathname).toBe("/search");
    expect(new URLSearchParams(location?.search).get("q")).toBe("abs workout");
    expect((location?.state as { searchFilters?: SearchFilterState } | null)?.searchFilters).toEqual(narrowed);
  });

  it("removes a saved search from its row", () => {
    useSavedSearchesStore.getState().save("lofi");
    render();
    act(() => buttonWithLabel(getString("search_saved_remove"))!.click());
    expect(useSavedSearchesStore.getState().entries).toEqual([]);
    expect(host.textContent).toBe("");
  });

  it("renames a saved search from its row", () => {
    useSavedSearchesStore.getState().save("lofi");
    render();
    act(() => buttonWithLabel(getString("search_saved_rename"))!.click());
    const input = document.querySelector("input")!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setValue.call(input, "Chill beats");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const form = document.querySelector("form")!;
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(useSavedSearchesStore.getState().entries[0]!.name).toBe("Chill beats");
    expect(document.querySelector("form")).toBeNull();
    expect(host.textContent).toContain("Chill beats");
  });
});
