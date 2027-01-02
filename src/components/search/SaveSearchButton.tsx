import { Bookmark } from 'lucide-react';
import { getString } from '../../lib/i18n/index';
import type { SearchFilterState } from '../../lib/searchFilterState';
import { useSavedSearchesStore } from '../../store/useSavedSearchesStore';

interface SaveSearchProps {
  query: string;
  filters?: SearchFilterState;
}

function useSaveToggle({ query, filters }: SaveSearchProps) {
  const saved = useSavedSearchesStore((state) => state.find(query, filters));
  const save = useSavedSearchesStore((state) => state.save);
  const remove = useSavedSearchesStore((state) => state.remove);
  const toggle = () => (saved ? remove(saved.id) : save(query, filters));
  return { saved, toggle };
}

/**
 * Pins the search on screen to Saved searches, or unpins it. The state flips the
 * moment it is clicked, at the click point, so a save never needs a second look.
 */
export function SaveSearchButton({ query, filters }: SaveSearchProps) {
  const { saved, toggle } = useSaveToggle({ query, filters });
  const label = getString(saved ? 'search_saved' : 'search_save');
  return (
    <button
      type="button"
      aria-pressed={saved !== undefined}
      aria-label={label}
      title={label}
      onClick={toggle}
      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
        saved
          ? 'bg-chrome-neutral-100 text-background'
          : 'bg-surface-container-high text-chrome-neutral-100 hover:bg-surface-container-highest'
      }`}
    >
      <Bookmark className="h-4 w-4" fill={saved ? 'currentColor' : 'none'} aria-hidden="true" />
      {label}
    </button>
  );
}

/** The same save as an icon, for a search history row; `className` places it. */
export function SaveSearchIconButton({ query, filters, className = '' }: SaveSearchProps & { className?: string }) {
  const { saved, toggle } = useSaveToggle({ query, filters });
  const label = getString(saved ? 'search_saved_remove' : 'search_save');
  return (
    <button
      type="button"
      aria-pressed={saved !== undefined}
      aria-label={label}
      title={label}
      onClick={toggle}
      className={`grid h-7 w-7 place-items-center rounded-full transition-opacity duration-200 ease-out hover:bg-surface-container-highest hover:text-chrome-neutral-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${saved ? 'text-chrome-neutral-100 opacity-100' : 'text-chrome-neutral-500 opacity-0 group-hover:opacity-100'} ${className}`}
    >
      <Bookmark className="h-3.5 w-3.5" fill={saved ? 'currentColor' : 'none'} aria-hidden="true" />
    </button>
  );
}
