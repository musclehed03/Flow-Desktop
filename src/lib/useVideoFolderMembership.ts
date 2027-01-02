import { useCallback, useEffect, useMemo, useState } from "react";

import {
  FOLDER_LIBRARY_UPDATED_EVENT,
  createFolder,
  loadFolders,
  setVideoInFolder,
  type StoredFolder,
} from "./folderLibrary";
import { getString } from "./i18n/index";
import { useUiStore } from "../store/useUiStore";
import type { VideoSummary } from "../types/video";

export interface FolderChoice {
  folder: StoredFolder;
  /** The video is filed in it, counting a change still being written. */
  saved: boolean;
  /** A change to this folder is being written. */
  busy: boolean;
}

/**
 * The folder sheet's rows for one video: each shows whether it holds the video, and
 * toggling one shows the new state at once and puts it back if the write fails.
 */
export function useVideoFolderMembership(video: VideoSummary | null) {
  const videoId = video?.id ?? null;
  const [folders, setFolders] = useState<StoredFolder[] | null>(null);
  // Changes being written, by folder id: they win over the loaded folders, which a
  // reload mid-write would otherwise flip back for a moment.
  const [pending, setPending] = useState<ReadonlyMap<string, boolean>>(() => new Map());

  useEffect(() => {
    if (!videoId) return;
    let cancelled = false;
    setFolders(null);
    setPending(new Map());
    const load = () => {
      loadFolders()
        .then((loaded) => {
          if (!cancelled) setFolders(loaded);
        })
        .catch((error) => {
          console.warn("Failed to load folders for the sheet", error);
          if (!cancelled) setFolders([]);
        });
    };
    load();
    window.addEventListener(FOLDER_LIBRARY_UPDATED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(FOLDER_LIBRARY_UPDATED_EVENT, load);
    };
  }, [videoId]);

  const holding = useMemo(
    () => new Set((folders ?? []).filter((folder) => folder.videos.some((held) => held.id === videoId)).map((folder) => folder.id)),
    [folders, videoId],
  );

  const choices = useMemo<FolderChoice[]>(
    () => (folders ?? []).map((folder) => ({
      folder,
      saved: pending.get(folder.id) ?? holding.has(folder.id),
      busy: pending.has(folder.id),
    })),
    [folders, pending, holding],
  );

  const write = useCallback(async (folder: StoredFolder, saved: boolean): Promise<void> => {
    if (!video) return;
    setPending((current) => new Map(current).set(folder.id, saved));
    const settle = (loaded?: StoredFolder[]) => {
      if (loaded) setFolders(loaded);
      setPending((current) => {
        const next = new Map(current);
        next.delete(folder.id);
        return next;
      });
    };
    try {
      await setVideoInFolder(folder.id, video, saved);
      // Read back before dropping the pending state, so the row never shows the old library.
      settle(await loadFolders().catch(() => undefined));
    } catch (error) {
      console.error("Failed to change a folder from the sheet", error);
      settle();
      useUiStore.getState().showToast({ variant: "error", message: getString("folder_update_failed") });
    }
  }, [video]);

  const toggle = useCallback((folderId: string) => {
    const choice = choices.find((candidate) => candidate.folder.id === folderId);
    if (!choice || choice.busy) return;
    void write(choice.folder, !choice.saved);
  }, [choices, write]);

  /** Makes a folder and files the video into it; rejects when the folder can't be made. */
  const create = useCallback(async (name: string) => {
    const folder = await createFolder(name);
    await write(folder, true);
  }, [write]);

  return { loaded: folders !== null, choices, toggle, create };
}
