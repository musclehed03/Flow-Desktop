import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/deepFlow", () => ({ deepFlowAllowsHistory: () => true }));
vi.mock("../lib/recap/recapQueue", () => ({ recapSearch: vi.fn(), recapQueriesCleared: vi.fn() }));

import { SETTINGS } from "../lib/settings/schema";
import { DEFAULT_SEARCH_FILTER_STATE, type SearchFilterState } from "../lib/searchFilterState";
import { useAppSettingsStore } from "./useAppSettingsStore";
import { useSavedSearchesStore, type SavedSearch } from "./useSavedSearchesStore";
import { useSearchHistoryStore } from "./useSearchHistoryStore";

const narrowed: SearchFilterState = { ...DEFAULT_SEARCH_FILTER_STATE, category: "videos" };
const entries = () => useSavedSearchesStore.getState().entries;

describe("saved searches", () => {
  beforeEach(() => {
    localStorage.clear();
    useAppSettingsStore.setState({ values: {} });
    useSavedSearchesStore.getState().clear();
    useSearchHistoryStore.getState().clear();
  });

  it("saves a search with its filters, named by its words", () => {
    useSavedSearchesStore.getState().save("abs workout science backed", narrowed);
    expect(entries()).toHaveLength(1);
    expect(entries()[0]).toMatchObject({ name: "abs workout science backed", query: "abs workout science backed", filters: narrowed });
  });

  it("keeps the default filter set as no filters, like a history entry", () => {
    useSavedSearchesStore.getState().save("lofi", DEFAULT_SEARCH_FILTER_STATE);
    expect(entries()[0]!.filters).toBeUndefined();
  });

  it("saving the same words with the same filters refreshes one entry, keeping its name", () => {
    const store = useSavedSearchesStore.getState();
    store.save("lofi");
    const id = entries()[0]!.id;
    store.rename(id, "Late night");
    store.save("other");
    store.save("  LOFI ");
    expect(entries().filter((entry) => entry.query.toLowerCase() === "lofi")).toHaveLength(1);
    expect(entries()[0]).toMatchObject({ id, name: "Late night", query: "lofi" });
  });

  it("keeps the same words saved twice when the filters differ", () => {
    const store = useSavedSearchesStore.getState();
    store.save("lofi");
    store.save("lofi", narrowed);
    expect(entries()).toHaveLength(2);
  });

  it("renames an entry, and ignores a blank rename", () => {
    const store = useSavedSearchesStore.getState();
    store.save("lofi");
    const id = entries()[0]!.id;
    store.rename(id, "  Chill beats  ");
    expect(entries()[0]!.name).toBe("Chill beats");
    store.rename(id, "   ");
    expect(entries()[0]!.name).toBe("Chill beats");
  });

  it("removes one entry and keeps the rest", () => {
    const store = useSavedSearchesStore.getState();
    store.save("a");
    store.save("b");
    store.remove(entries().find((entry) => entry.query === "a")!.id);
    expect(entries().map((entry) => entry.query)).toEqual(["b"]);
  });

  it("is kept across launches", () => {
    useSavedSearchesStore.getState().save("synthwave", narrowed);
    const stored = JSON.parse(localStorage.getItem("flow_saved_searches") ?? "[]");
    expect(stored[0]).toMatchObject({ query: "synthwave", filters: narrowed });
  });

  it("finds the entry a search belongs to, by words and filters together", () => {
    const store = useSavedSearchesStore.getState();
    store.save("lofi", narrowed);
    expect(store.find(" LOFI", narrowed)?.query).toBe("lofi");
    expect(store.find("lofi")).toBeUndefined();
    expect(store.find("other", narrowed)).toBeUndefined();
  });

  it("saves while history saving is paused, when history keeps nothing", () => {
    useAppSettingsStore.setState({ values: { [SETTINGS.SEARCH_HISTORY_ENABLED]: "false" } });
    useSearchHistoryStore.getState().record("lofi");
    expect(useSearchHistoryStore.getState().entries).toEqual([]);
    useSavedSearchesStore.getState().save("lofi");
    expect(entries().map((entry) => entry.query)).toEqual(["lofi"]);
  });

  it("is never pushed out by the history cap or aged out by retention", () => {
    useAppSettingsStore.setState({
      values: {
        [SETTINGS.SEARCH_HISTORY_MAX_SIZE]: "2",
        [SETTINGS.AUTO_DELETE_SEARCH_HISTORY]: "true",
        [SETTINGS.SEARCH_HISTORY_RETENTION_DAYS]: "1",
      },
    });
    const history = useSearchHistoryStore.getState();
    const saved = useSavedSearchesStore.getState();
    for (let i = 0; i < 5; i += 1) {
      history.record(`q${i}`);
      saved.save(`q${i}`);
    }
    expect(useSearchHistoryStore.getState().entries).toHaveLength(2);
    expect(entries()).toHaveLength(5);
    // A year-old saved search is still there: nothing in this store reads the date back.
    const ancient: SavedSearch = { ...entries()[0]!, savedAt: Date.now() - 365 * 86_400_000 };
    useSavedSearchesStore.setState({ entries: [ancient] });
    expect(entries()).toEqual([ancient]);
  });

  it("keeps each profile's saved searches apart", async () => {
    useSavedSearchesStore.getState().save("default profile search");
    vi.resetModules();
    (window as unknown as { __FLOW_PROFILE__?: unknown }).__FLOW_PROFILE__ = { id: "day", isDefault: false };
    try {
      const fresh = await import("./useSavedSearchesStore");
      expect(fresh.useSavedSearchesStore.getState().entries).toEqual([]);
      fresh.useSavedSearchesStore.getState().save("day profile search");
      expect(localStorage.getItem("p:day:flow_saved_searches")).toContain("day profile search");
      expect(localStorage.getItem("flow_saved_searches")).toContain("default profile search");
      expect(localStorage.getItem("flow_saved_searches")).not.toContain("day profile search");
    } finally {
      delete (window as unknown as { __FLOW_PROFILE__?: unknown }).__FLOW_PROFILE__;
    }
  });
});
