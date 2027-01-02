import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../ui/Button';
import { TextInput } from '../ui/TextInput';
import { getString } from '../../lib/i18n/index';
import { useSavedSearchesStore, type SavedSearch } from '../../store/useSavedSearchesStore';

export const SAVED_SEARCH_NAME_MAX_LENGTH = 80;

/** Renames one saved search; the words it runs stay whatever they were saved with. */
export function RenameSavedSearchDialog({ entry, onClose }: { entry: SavedSearch; onClose: () => void }) {
  const rename = useSavedSearchesStore((state) => state.rename);
  const [name, setName] = useState(entry.name);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const save = (event: FormEvent) => {
    event.preventDefault();
    rename(entry.id, name);
    onClose();
  };

  // In a portal: the page clips what it holds.
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-chrome-black/70 p-4" onClick={onClose} role="presentation">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-saved-search-title"
        onSubmit={save}
        onClick={(event) => event.stopPropagation()}
        className="animate-fade-in flex w-full max-w-sm flex-col gap-5 rounded-2xl border border-outline-soft bg-surface-container p-6"
      >
        <h2 id="rename-saved-search-title" className="text-lg font-bold tracking-tight text-chrome-neutral-100">
          {getString('search_saved_rename')}
        </h2>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-chrome-neutral-400">{getString('search_saved_name')}</span>
          <TextInput
            value={name}
            onChange={setName}
            maxLength={SAVED_SEARCH_NAME_MAX_LENGTH}
            placeholder={entry.query}
            autoFocus
            dir="auto"
            className="py-2"
          />
        </label>
        <p dir="auto" className="truncate text-xs text-chrome-neutral-500">{entry.query}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {getString('cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={name.trim() === ''}>
            {getString('save')}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
