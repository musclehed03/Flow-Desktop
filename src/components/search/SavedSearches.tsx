import { useState } from 'react';
import { Bookmark, Pencil, X } from 'lucide-react';
import { getString } from '../../lib/i18n/index';
import { filterSummary } from '../../lib/searchFilterOptions';
import { useRunSearch } from '../../lib/useRunSearch';
import { useSavedSearchesStore, type SavedSearch } from '../../store/useSavedSearchesStore';
import { RenameSavedSearchDialog } from './RenameSavedSearchDialog';

const hoverButton =
  'absolute top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-chrome-neutral-500 opacity-0 transition-opacity duration-200 ease-out hover:bg-surface-container-highest hover:text-chrome-neutral-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary group-hover:opacity-100';

/**
 * The searches saved on purpose. Unlike Recent searches they are never capped,
 * aged out, or paused away: a saved search stays until its owner removes it.
 */
export function SavedSearches() {
  const entries = useSavedSearchesStore((state) => state.entries);
  const remove = useSavedSearchesStore((state) => state.remove);
  const runSearch = useRunSearch();
  const [renaming, setRenaming] = useState<SavedSearch | null>(null);
  if (entries.length === 0) return null;

  return (
    <section className="min-w-0">
      <div className="mb-3 flex items-center justify-between px-1">
        <h2 className="text-xl font-bold tracking-tight text-chrome-neutral-100">{getString('search_home_saved')}</h2>
      </div>
      <ul className="flex flex-col rounded-2xl surface-panel p-1.5">
        {entries.map((entry) => {
          const summary = entry.filters ? filterSummary(entry.filters) : '';
          const detail = [entry.name !== entry.query ? entry.query : '', summary].filter(Boolean).join(' · ');
          return (
            <li key={entry.id} className="group relative">
              <button
                type="button"
                onClick={() => runSearch(entry.query, entry.filters)}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2 pe-20 text-start transition-colors duration-200 ease-out hover:bg-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Bookmark className="h-4 w-4 shrink-0 text-chrome-neutral-100" fill="currentColor" aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span dir="auto" className="truncate text-sm text-chrome-neutral-100">{entry.name}</span>
                  {detail && <span dir="auto" className="truncate text-xs text-chrome-neutral-400">{detail}</span>}
                </span>
              </button>
              <button
                type="button"
                aria-label={getString('search_saved_rename')}
                title={getString('search_saved_rename')}
                onClick={() => setRenaming(entry)}
                className={`${hoverButton} end-10`}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label={getString('search_saved_remove')}
                title={getString('search_saved_remove')}
                onClick={() => remove(entry.id)}
                className={`${hoverButton} end-2`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          );
        })}
      </ul>
      {renaming && <RenameSavedSearchDialog entry={renaming} onClose={() => setRenaming(null)} />}
    </section>
  );
}
