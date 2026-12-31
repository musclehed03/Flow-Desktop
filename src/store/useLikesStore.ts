import { create } from "zustand";
import { isNonYoutubeId } from "../lib/titleId";
import { getSetting, setSetting } from "../lib/api/db";
import { getMusicQueue } from "../lib/api/music";
import { readCachedOfficialVideo } from "../lib/officialVideo";
import { autoDownloadLikedSong } from "../lib/autoDownload";
import { recapLikedSong } from "../lib/recap/musicSession";
import type { SongItem } from "../types/music";
import type { VideoSummary } from "../types/video";

export const LIKES_LIBRARY_UPDATED_EVENT = "flow:likes-library-updated";
const LIKES_SETTING_KEY = "liked_items";

export type LikedItemKind = "video" | "music";

export interface LikedVideoItem {
  kind: "video";
  id: string;
  likedAt: string;
  video: VideoSummary;
  /**
   * The same track's other presentation — the song (audio upload) ID when this
   * video is a track's official video — once the one-player official-video
   * resolution has linked them. A like belongs to the track, not to one
   * upload, so lookups match either ID. Absent on entries liked before the
   * pair was ever resolved; filled in additively as tracks resolve.
   */
  pairedId?: string;
}

export interface LikedMusicItem {
  kind: "music";
  id: string;
  likedAt: string;
  song: SongItem;
  /** The same track's official-video ID; see {@link LikedVideoItem.pairedId}. */
  pairedId?: string;
}

export type LikedItem = LikedVideoItem | LikedMusicItem;

/** Every upload ID a like covers: its own, plus the paired presentation's. */
export const likeTrackIds = (item: LikedItem): string[] =>
  item.pairedId && item.pairedId !== item.id ? [item.id, item.pairedId] : [item.id];

/** True when the like covers this upload ID, as its own ID or as the pair. */
export const likeCoversId = (item: LikedItem, id: string): boolean =>
  item.id === id || item.pairedId === id;

/** The like entry covering any of these IDs (a track's presentations), if one exists. */
export const findTrackLike = (items: LikedItem[], ...ids: string[]): LikedItem | undefined =>
  items.find((item) => ids.some((id) => Boolean(id) && likeCoversId(item, id)));

/** Pair-aware like state for one upload ID: liked if either presentation is. */
export const isTrackLiked = (items: LikedItem[], id: string): boolean =>
  Boolean(id) && items.some((item) => likeCoversId(item, id));

const songId = (song: SongItem) => song.videoId ?? song.id;
const itemKey = (kind: LikedItemKind, id: string) => `${kind}:${id}`;

function isStubMusicLike(item: LikedItem): item is LikedMusicItem {
  if (item.kind !== "music") return false;
  const song = item.song;
  if (!song) return true;
  const hasTitle = Boolean(song.title && song.title.trim());
  const hasArtist = Boolean(song.artists?.some((a) => a?.name));
  return !hasTitle || !hasArtist;
}

function normalizeItems(items: LikedItem[]) {
  return [...items].sort((a, b) => Date.parse(b.likedAt) - Date.parse(a.likedAt));
}

async function persist(items: LikedItem[]) {
  await setSetting(LIKES_SETTING_KEY, JSON.stringify(normalizeItems(items)));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(LIKES_LIBRARY_UPDATED_EVENT));
  }
}

interface LikesState {
  items: LikedItem[];
  loaded: boolean;
  load: () => Promise<void>;
  enrichStubs: () => Promise<void>;
  isLikedVideo: (videoId: string) => boolean;
  isLikedSong: (song: SongItem) => boolean;
  toggleVideo: (video: VideoSummary) => Promise<boolean>;
  toggleSong: (song: SongItem) => Promise<boolean>;
  /**
   * Records that two upload IDs are one track's two presentations (song ↔
   * official video), learned from official-video resolution. Stamps the pair
   * onto the track's like entry, or merges two entries for the same track
   * into one; a no-op when neither side is liked.
   */
  noteTrackPair: (audioId: string, videoId: string) => Promise<void>;
  remove: (kind: LikedItemKind, id: string) => Promise<void>;
  /** Unlikes several in one write and returns them for Undo; nothing changes if the write fails. */
  removeMany: (items: LikedItem[]) => Promise<LikedItem[]>;
  /** Puts unliked items back as they were, keeping when each was liked. */
  restore: (items: LikedItem[]) => Promise<void>;
  clear: () => Promise<void>;
}

export const useLikesStore = create<LikesState>((set, get) => ({
  items: [],
  loaded: false,

  load: async () => {
    if (get().loaded) return;
    try {
      const raw = await getSetting(LIKES_SETTING_KEY);
      const parsed = raw ? (JSON.parse(raw) as LikedItem[]) : [];
      set({ items: normalizeItems(Array.isArray(parsed) ? parsed : []), loaded: true });
    } catch (error) {
      console.warn("Failed to load likes", error);
      set({ loaded: true });
    }
    void get().enrichStubs();
  },

  enrichStubs: async () => {
    const stubs = get().items.filter(isStubMusicLike);
    if (stubs.length === 0) return;
    const ids = Array.from(
      new Set(
        stubs
          .map((item) => item.song?.videoId ?? item.song?.id ?? item.id)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (ids.length === 0) return;

    const fetched = new Map<string, SongItem>();
    try {
      for (let i = 0; i < ids.length; i += 50) {
        const page = await getMusicQueue(ids.slice(i, i + 50));
        for (const song of page.items) {
          if (song.videoId) fetched.set(song.videoId, song);
          if (song.id) fetched.set(song.id, song);
        }
      }
    } catch (error) {
      console.warn("Failed to enrich liked songs", error);
      return;
    }
    if (fetched.size === 0) return;

    let changed = false;
    const next = get().items.map((item) => {
      if (!isStubMusicLike(item)) return item;
      const key = item.song?.videoId ?? item.song?.id ?? item.id;
      const song = key ? fetched.get(key) : undefined;
      if (!song) return item;
      changed = true;
      return { ...item, song };
    });
    if (!changed) return;
    set({ items: normalizeItems(next) });
    await persist(next);
  },

  isLikedVideo: (videoId) => isTrackLiked(get().items, videoId),

  isLikedSong: (song) => isTrackLiked(get().items, songId(song)),

  toggleVideo: async (video) => {
    if (isNonYoutubeId(video.id)) return false;
    await get().load();
    const existing = findTrackLike(get().items, video.id);
    const next = existing
      ? get().items.filter((item) => item !== existing)
      : [
          {
            kind: "video" as const,
            id: video.id,
            likedAt: new Date().toISOString(),
            video,
          },
          ...get().items,
        ];
    set({ items: normalizeItems(next) });
    await persist(next);
    return !existing;
  },

  toggleSong: async (song) => {
    if (isNonYoutubeId(song.videoId ?? song.id)) return false;
    await get().load();
    const id = songId(song);
    // If the official video for this track was already resolved this session,
    // the new like carries the pair from birth, so the video presentation
    // shows liked without waiting for the next resolution.
    const cached = readCachedOfficialVideo(song);
    const pairedId =
      cached?.status === "available" && cached.videoId !== id ? cached.videoId : undefined;
    const existing = findTrackLike(get().items, id, ...(pairedId ? [pairedId] : []));
    const next = existing
      ? get().items.filter((item) => item !== existing)
      : [
          {
            kind: "music" as const,
            id,
            ...(pairedId ? { pairedId } : {}),
            likedAt: new Date().toISOString(),
            song,
          },
          ...get().items,
        ];
    set({ items: normalizeItems(next) });
    await persist(next);
    if (!existing) {
      void autoDownloadLikedSong(song);
      recapLikedSong(song);
    }
    return !existing;
  },

  noteTrackPair: async (audioId, videoId) => {
    if (!audioId || !videoId || audioId === videoId) return;
    await get().load();
    const items = get().items;
    const audioEntry = findTrackLike(items, audioId);
    const videoEntry = findTrackLike(items, videoId);
    if (!audioEntry && !videoEntry) return;

    if (audioEntry && videoEntry && audioEntry !== videoEntry) {
      // The track was liked once per presentation before the pair was known:
      // merge into the earlier like so the track counts exactly once.
      const survivor =
        Date.parse(audioEntry.likedAt) <= Date.parse(videoEntry.likedAt) ? audioEntry : videoEntry;
      const loser = survivor === audioEntry ? videoEntry : audioEntry;
      const merged: LikedItem = {
        ...survivor,
        pairedId: survivor.id === audioId ? videoId : audioId,
      };
      const next = items
        .filter((item) => item !== loser)
        .map((item) => (item === survivor ? merged : item));
      set({ items: normalizeItems(next) });
      await persist(next);
      return;
    }

    const entry = (audioEntry ?? videoEntry) as LikedItem;
    const counterpart = entry.id === audioId ? videoId : audioId;
    if (entry.pairedId === counterpart) return;
    const next = items.map((item) =>
      item === entry ? ({ ...item, pairedId: counterpart } as LikedItem) : item,
    );
    set({ items: normalizeItems(next) });
    await persist(next);
  },

  remove: async (kind, id) => {
    await get().load();
    const key = itemKey(kind, id);
    const items = get().items;
    // Exact entry first; otherwise the entry covering this ID as its pair —
    // either way the track's one like is what goes.
    const next = items.some((item) => itemKey(item.kind, item.id) === key)
      ? items.filter((item) => itemKey(item.kind, item.id) !== key)
      : items.filter((item) => !likeCoversId(item, id));
    set({ items: normalizeItems(next) });
    await persist(next);
  },

  removeMany: async (items) => {
    await get().load();
    const keys = new Set(items.map((item) => itemKey(item.kind, item.id)));
    const previous = get().items;
    const removed = previous.filter((item) => keys.has(itemKey(item.kind, item.id)));
    const next = previous.filter((item) => !keys.has(itemKey(item.kind, item.id)));
    set({ items: next });
    try {
      await persist(next);
    } catch (error) {
      set({ items: previous });
      throw error;
    }
    return removed;
  },

  restore: async (items) => {
    await get().load();
    const previous = get().items;
    // An item comes back only if no live entry already covers its track under
    // either presentation — restoring a pair's other half must not resurrect
    // a second like for the same track.
    const held = new Set(previous.flatMap(likeTrackIds));
    const returning = items.filter((item) => {
      if (likeTrackIds(item).some((id) => held.has(id))) return false;
      likeTrackIds(item).forEach((id) => held.add(id));
      return true;
    });
    const next = normalizeItems([...previous, ...returning]);
    set({ items: next });
    try {
      await persist(next);
    } catch (error) {
      set({ items: previous });
      throw error;
    }
  },

  clear: async () => {
    set({ items: [] });
    await persist([]);
  },
}));
