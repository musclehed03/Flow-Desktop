import { create } from "zustand";
import {
  DEFAULT_SEARCH_FILTER_STATE,
  isDefaultFilterState,
  sameFilterState,
  sanitizeFilterState,
  type SearchFilterState,
} from "../lib/searchFilterState";
import { profileStorage } from "../lib/storage/profileStorage";

const STORAGE_KEY = "flow_saved_searches";

export interface SavedSearch {
  id: string;
  /** The label the list shows; starts as the query and can be renamed. */
  name: string;
  query: string;
  /** The filters to run it with again; absent means the defaults. */
  filters?: SearchFilterState;
  savedAt: number;
}

let idCounter = 0;
function createSavedSearchId(): string {
  idCounter += 1;
  return `saved-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

function load(): SavedSearch[] {
  try {
    const raw = profileStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is SavedSearch =>
          typeof entry?.id === "string" &&
          typeof entry?.query === "string" &&
          entry.query.trim() !== "" &&
          typeof entry?.savedAt === "number",
      )
      .map((entry) => ({
        id: entry.id,
        name: typeof entry.name === "string" && entry.name.trim() !== "" ? entry.name : entry.query,
        query: entry.query,
        filters: sanitizeFilterState(entry.filters),
        savedAt: entry.savedAt,
      }));
  } catch {
    return [];
  }
}

function persist(entries: SavedSearch[]) {
  try {
    profileStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch (error) {
    console.warn("Failed to save saved searches", error);
  }
}

const sameQuery = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The default filter set is stored as no filters, like a history entry's. */
const keptFilters = (filters?: SearchFilterState): SearchFilterState | undefined =>
  filters && !isDefaultFilterState(filters) ? filters : undefined;

const matches = (entry: SavedSearch, query: string, filters?: SearchFilterState): boolean =>
  sameQuery(entry.query, query) &&
  sameFilterState(entry.filters ?? DEFAULT_SEARCH_FILTER_STATE, filters ?? DEFAULT_SEARCH_FILTER_STATE);

interface SavedSearchesState {
  entries: SavedSearch[];
  /**
   * Pins a search to the list. Saving is deliberate, so nothing here asks the history
   * settings: it works while history saving is paused, and no cap or retention ever
   * pushes a saved search out. Saving the same words with the same filters again
   * refreshes that entry (and moves it to the top) instead of duplicating it.
   */
  save: (query: string, filters?: SearchFilterState) => void;
  /** The saved entry a search's words and filters belong to, if it was saved. */
  find: (query: string, filters?: SearchFilterState) => SavedSearch | undefined;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}

export const useSavedSearchesStore = create<SavedSearchesState>((set, get) => ({
  entries: load(),
  save: (query, filters) => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const kept = keptFilters(filters);
    set((state) => {
      const existing = state.entries.find((entry) => matches(entry, trimmed, kept));
      const entries = existing
        ? [
            { ...existing, filters: kept, savedAt: Date.now() },
            ...state.entries.filter((entry) => entry.id !== existing.id),
          ]
        : [
            { id: createSavedSearchId(), name: trimmed, query: trimmed, filters: kept, savedAt: Date.now() },
            ...state.entries,
          ];
      persist(entries);
      return { entries };
    });
  },
  find: (query, filters) => get().entries.find((entry) => matches(entry, query, filters)),
  rename: (id, name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    set((state) => {
      if (!state.entries.some((entry) => entry.id === id)) return state;
      const entries = state.entries.map((entry) => (entry.id === id ? { ...entry, name: trimmed } : entry));
      persist(entries);
      return { entries };
    });
  },
  remove: (id) =>
    set((state) => {
      const entries = state.entries.filter((entry) => entry.id !== id);
      persist(entries);
      return { entries };
    }),
  clear: () => {
    persist([]);
    set({ entries: [] });
  },
}));
