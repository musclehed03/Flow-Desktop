import { getSetting, setSetting } from "./api/db";
import type { VideoSummary } from "../types/video";

/**
 * A folder of your own: a named place videos live, filed by hand. It is a filing cabinet,
 * not a playlist — no playing order and no queue of its own; opening one shows its videos
 * to pick from. Stored whole under one settings key, like the playlist library, so a
 * profile's folders are that profile's alone.
 */
export interface StoredFolder {
  id: string;
  name: string;
  videos: VideoSummary[];
  createdAt: string;
}

const FOLDERS_SETTING_KEY = "user_folders";
export const FOLDER_LIBRARY_UPDATED_EVENT = "flow:folder-library-updated";

export const normalizeFolder = (folder: StoredFolder): StoredFolder => ({
  ...folder,
  name: folder.name?.trim() || "Untitled folder",
  videos: folder.videos ?? [],
  createdAt: folder.createdAt ?? new Date(0).toISOString(),
});

let libraryWrites: Promise<unknown> = Promise.resolve();

/**
 * Every change reads the stored folders and writes them back whole, so two at once would
 * undo one another. They run one at a time instead, like the playlist library's writes.
 * A change must not start another from inside itself.
 */
function withFolderWrite<T>(change: () => Promise<T>): Promise<T> {
  const run = libraryWrites.then(change, change);
  libraryWrites = run.catch(() => undefined);
  return run;
}

export const loadFolders = async (): Promise<StoredFolder[]> => {
  const foldersJson = await getSetting(FOLDERS_SETTING_KEY);
  if (!foldersJson) return [];
  const parsed = JSON.parse(foldersJson) as StoredFolder[];
  return Array.isArray(parsed) ? parsed.map(normalizeFolder) : [];
};

export const getFolderById = async (folderId: string): Promise<StoredFolder | null> => {
  const folders = await loadFolders();
  return folders.find((folder) => folder.id === folderId) ?? null;
};

const persistFolders = async (folders: StoredFolder[]) => {
  await setSetting(FOLDERS_SETTING_KEY, JSON.stringify(folders.map(normalizeFolder)));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(FOLDER_LIBRARY_UPDATED_EVENT));
  }
};

export const createFolder = async (name: string): Promise<StoredFolder> => withFolderWrite(async () => {
  const folders = await loadFolders();
  const folder: StoredFolder = {
    // The suffix keeps two folders made in the same millisecond from sharing an id.
    id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim() || "Untitled folder",
    videos: [],
    createdAt: new Date().toISOString(),
  };
  await persistFolders([...folders, folder]);
  return folder;
});

export const renameFolder = async (folderId: string, name: string): Promise<StoredFolder | null> =>
  withFolderWrite(async () => {
    const folders = await loadFolders();
    const target = folders.find((folder) => folder.id === folderId);
    if (!target) return null;
    const updated: StoredFolder = { ...target, name: name.trim() || target.name };
    await persistFolders(folders.map((folder) => (folder.id === folderId ? updated : folder)));
    return updated;
  });

/** Deletes the folder only: the videos in it are references, and stay wherever else they live. */
export const deleteFolder = async (folderId: string): Promise<void> => withFolderWrite(async () => {
  const folders = await loadFolders();
  if (!folders.some((folder) => folder.id === folderId)) return;
  await persistFolders(folders.filter((folder) => folder.id !== folderId));
});

const updateFolderVideos = async (
  folderId: string,
  videos: VideoSummary[] | ((current: VideoSummary[]) => VideoSummary[]),
): Promise<StoredFolder | null> => withFolderWrite(async () => {
  const folders = await loadFolders();
  const target = folders.find((folder) => folder.id === folderId);
  if (!target) return null;
  const nextVideos = typeof videos === "function" ? videos(target.videos) : videos;
  if (nextVideos === target.videos) return target;
  const updated: StoredFolder = { ...target, videos: nextVideos };
  await persistFolders(folders.map((folder) => (folder.id === folderId ? updated : folder)));
  return updated;
});

/** Files a video into a folder; a video already there is not filed twice. */
export const addVideoToFolder = (folderId: string, video: VideoSummary) =>
  updateFolderVideos(folderId, (videos) =>
    videos.some((held) => held.id === video.id) ? videos : [...videos, video],
  );

/** Files every video the folder lacks; says how many were new to it. */
export const addVideosToFolder = async (
  folderId: string,
  videos: VideoSummary[],
): Promise<{ folder: StoredFolder; added: number } | null> => withFolderWrite(async () => {
  const folders = await loadFolders();
  const target = folders.find((folder) => folder.id === folderId);
  if (!target) return null;

  const held = new Set(target.videos.map((video) => video.id));
  const incoming = videos.filter((video) => {
    if (held.has(video.id)) return false;
    held.add(video.id);
    return true;
  });
  if (incoming.length === 0) return { folder: target, added: 0 };

  const updated: StoredFolder = { ...target, videos: [...target.videos, ...incoming] };
  await persistFolders(folders.map((folder) => (folder.id === folderId ? updated : folder)));
  return { folder: updated, added: incoming.length };
});

export const removeVideoFromFolder = (folderId: string, videoId: string) =>
  updateFolderVideos(folderId, (videos) =>
    videos.some((video) => video.id === videoId)
      ? videos.filter((video) => video.id !== videoId)
      : videos,
  );

/** Puts a video in a folder or takes it out — the Save sheet's toggle. */
export const setVideoInFolder = (folderId: string, video: VideoSummary, present: boolean) =>
  present ? addVideoToFolder(folderId, video) : removeVideoFromFolder(folderId, video.id);
