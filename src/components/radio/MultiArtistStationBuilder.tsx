import { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { getString } from "../../lib/i18n/index";
import { fetchLibraryArtists, searchCatalogArtists } from "../../lib/multiArtistSearch";
import { useDebounce } from "../../lib/useDebounce";
import { useMusicPlayerStore } from "../../store/useMusicPlayerStore";
import type { ArtistItem } from "../../types/music";

/**
 * Multi-artist station picker: library artists plus catalog search, merged
 * and deduplicated. Collapsed by default so the library fetch only runs when
 * the picker opens. Playback starts from the first roots and the refill
 * rotation discovers across the rest.
 */
export function MultiArtistStationBuilder() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounce(query);
  const [library, setLibrary] = useState<ArtistItem[]>([]);
  const [catalog, setCatalog] = useState<ArtistItem[]>([]);
  const [selected, setSelected] = useState<ArtistItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(false);
  const [libraryAttempt, setLibraryAttempt] = useState(0);
  const [starting, setStarting] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    setError(false);
    fetchLibraryArtists().then((artists) => {
      if (!live) return;
      setLibrary(artists);
      setLoading(false);
    }).catch(() => { if (live) { setError(true); setLoading(false); } });
    return () => { live = false; };
  }, [open, libraryAttempt]);

  useEffect(() => {
    if (!debouncedQuery.trim()) { setCatalog([]); setSearching(false); return; }
    let live = true;
    setSearching(true);
    searchCatalogArtists(debouncedQuery).then((artists) => { if (live) { setCatalog(artists); setSearching(false); } })
      .catch(() => { if (live) { setError(true); setSearching(false); } });
    return () => { live = false; };
  }, [debouncedQuery]);

  const selectedIds = useMemo(() => new Set(selected.map((artist) => artist.id)), [selected]);
  // Picked artists stay in the list, marked added: the row she clicked must
  // not vanish from under her cursor, and the list must not change shape
  // while she is deciding whether the click landed.
  const candidates = useMemo(() => {
    const needle = debouncedQuery.trim().toLowerCase();
    const seen = new Set<string>();
    const out: ArtistItem[] = [];
    for (const artist of [...library, ...catalog]) {
      if (seen.has(artist.id)) continue;
      seen.add(artist.id);
      if (needle && !artist.title.toLowerCase().includes(needle)) continue;
      out.push(artist);
    }
    return out;
  }, [library, catalog, debouncedQuery]);

  const start = async () => {
    if (!selected.length || starting) return;
    setStarting(true);
    try {
      await useMusicPlayerStore.getState().startMultiArtistStation(selected);
    } finally {
      setStarting(false);
    }
  };

  return <section className="mb-6 rounded-2xl border border-outline-variant p-4 text-on-surface">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-xl font-semibold">{getString('settings_radio_multiArtist')}</h2>
      <button type="button" aria-expanded={open} data-tooltip={getString(open ? 'settings_radio_multiArtistHide' : 'settings_radio_multiArtistNew')}
        onClick={() => setOpen((value) => !value)} className="rounded-full border border-outline-variant px-4 py-2">
        {open ? "▾" : "▸"} {getString(open ? 'settings_radio_multiArtistHide' : 'settings_radio_multiArtistNew')}
      </button>
    </div>
    {open && <>
      <p className="mt-2 text-sm text-on-surface-variant">{getString('settings_radio_multiArtistDescription')}</p>
      <div className="mt-3 flex flex-wrap gap-2" aria-label={getString('settings_radio_multiArtistSelected')}>
        {selected.map((artist) => <span key={artist.id} className="flex items-center gap-2 rounded-full border border-outline-variant px-3 py-1">
          {artist.title}
          <button type="button" aria-label={getString('settings_radio_multiArtistRemove', artist.title)}
            data-tooltip={getString('settings_radio_multiArtistRemove', artist.title)}
            onClick={() => setSelected((roots) => roots.filter((root) => root.id !== artist.id))}
            className="rounded-lg px-1">×</button>
        </span>)}
      </div>
      <input ref={searchRef} aria-label={getString('settings_radio_multiArtistSearch')} placeholder={getString('settings_radio_multiArtistSearch')}
        value={query} onChange={(event) => setQuery(event.target.value)}
        data-tooltip={getString('settings_radio_multiArtistSearch')}
        className="mt-3 w-full rounded-lg border border-outline-variant bg-surface px-2 py-1 text-on-surface" />
      {loading && <p role="status" className="mt-2 text-sm text-on-surface-variant">{getString('settings_radio_multiArtistLoading')}</p>}
      {searching && <p role="status" className="mt-2 text-sm text-on-surface-variant">{getString('settings_radio_multiArtistSearching')}</p>}
      <ul aria-busy={searching} className="mt-2 flex flex-col gap-1">
        {candidates.map((artist) => {
          const added = selectedIds.has(artist.id);
          return <li key={artist.id}>
            <button type="button" disabled={added}
              data-tooltip={getString(added ? 'settings_radio_multiArtistAdded' : 'settings_radio_multiArtistAdd', artist.title)}
              onClick={() => { setSelected((roots) => [...roots, artist]); searchRef.current?.focus({ preventScroll: true }); }}
              className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-start ${added ? "border-[var(--color-primary)]" : "border-outline-variant"}`}>
              <span>{artist.title}</span>
              {added && <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--color-primary)]">
                <Check size={14} />{getString('settings_radio_multiArtistAddedLabel')}</span>}
            </button>
          </li>;
        })}
      </ul>
      {!loading && !candidates.length && <p className="mt-2 text-sm text-on-surface-variant">
        {getString(query.trim() ? 'settings_radio_multiArtistEmpty' : 'settings_radio_multiArtistLibraryEmpty')}</p>}
      {error && <p role="status" className="mt-2 text-sm text-on-surface">{getString('settings_radio_multiArtistFailed')}{" "}
        <button type="button" className="rounded-lg border border-outline-variant px-3 py-1"
          onClick={() => setLibraryAttempt((attempt) => attempt + 1)}>{getString('settings_radio_retry')}</button></p>}
      <button type="button" disabled={!selected.length || starting} data-tooltip={getString('settings_radio_multiArtistStart')}
        onClick={() => void start()}
        className="mt-3 rounded-full border border-outline-variant px-4 py-2 disabled:opacity-50">
        {starting ? getString('settings_radio_multiArtistStarting') : getString('settings_radio_multiArtistStart')}
      </button>
    </>}
  </section>;
}
