import { beforeEach, describe, expect, it, vi } from "vitest";

import type { VideoSummary } from "../types/video";

// One settings store per profile in the real app: the backend serves the active profile's
// own database. The mock stands in for that backend, and `useProfile` swaps which
// profile's store is active so the tests can prove folders never cross profiles.
const backend = vi.hoisted(() => ({
  store: new Map<string, string>(),
  writes: 0,
}));

vi.mock("./api/db", () => ({
  getSetting: async (key: string) => backend.store.get(key) ?? null,
  setSetting: async (key: string, value: string) => {
    backend.writes += 1;
    backend.store.set(key, value);
  },
}));

import {
  FOLDER_LIBRARY_UPDATED_EVENT,
  addVideoToFolder,
  addVideosToFolder,
  createFolder,
  deleteFolder,
  getFolderById,
  loadFolders,
  removeVideoFromFolder,
  renameFolder,
  setVideoInFolder,
} from "./folderLibrary";

const video = (id: string, extra: Partial<VideoSummary> = {}): VideoSummary => ({
  id,
  title: id,
  channelName: "chan",
  thumbnailUrl: `thumb-${id}`,
  ...extra,
});

const profileA = new Map<string, string>();
const profileB = new Map<string, string>();
const useProfile = (store: Map<string, string>) => {
  backend.store = store;
};

beforeEach(() => {
  profileA.clear();
  profileB.clear();
  backend.writes = 0;
  useProfile(profileA);
});

describe("folderLibrary", () => {
  it("creates a folder with a trimmed name and reads it back", async () => {
    const folder = await createFolder("  Ab workouts  ");
    expect(folder.name).toBe("Ab workouts");
    expect(folder.videos).toEqual([]);
    expect(await loadFolders()).toEqual([folder]);
    expect(await getFolderById(folder.id)).toEqual(folder);
    expect(await getFolderById("nope")).toBeNull();
  });

  it("names an unnamed folder Untitled folder", async () => {
    const folder = await createFolder("   ");
    expect(folder.name).toBe("Untitled folder");
  });

  it("keeps everything under the one user_folders key", async () => {
    const folder = await createFolder("Rolling");
    await addVideoToFolder(folder.id, video("v1"));
    expect([...profileA.keys()]).toEqual(["user_folders"]);
  });

  it("announces every change on the updated event", async () => {
    const heard = vi.fn();
    window.addEventListener(FOLDER_LIBRARY_UPDATED_EVENT, heard);
    try {
      const folder = await createFolder("Workouts");
      await addVideoToFolder(folder.id, video("v1"));
      await renameFolder(folder.id, "Abs");
      await deleteFolder(folder.id);
      expect(heard).toHaveBeenCalledTimes(4);
    } finally {
      window.removeEventListener(FOLDER_LIBRARY_UPDATED_EVENT, heard);
    }
  });

  it("renames a folder and keeps the old name when the new one is blank", async () => {
    const folder = await createFolder("Old");
    expect((await renameFolder(folder.id, "  New name "))?.name).toBe("New name");
    expect((await renameFolder(folder.id, "   "))?.name).toBe("New name");
    expect(await renameFolder("missing", "X")).toBeNull();
    expect((await loadFolders())[0]?.name).toBe("New name");
  });

  it("deletes a folder; deleting a missing one writes nothing", async () => {
    const kept = await createFolder("Kept");
    const gone = await createFolder("Gone");
    await deleteFolder(gone.id);
    expect((await loadFolders()).map((folder) => folder.id)).toEqual([kept.id]);
    const writes = backend.writes;
    await deleteFolder("missing");
    expect(backend.writes).toBe(writes);
  });

  it("files a video once, however many times it is added", async () => {
    const folder = await createFolder("Abs");
    await addVideoToFolder(folder.id, video("v1"));
    const again = await addVideoToFolder(folder.id, video("v1"));
    expect(again?.videos.map((held) => held.id)).toEqual(["v1"]);
    expect(await addVideoToFolder("missing", video("v2"))).toBeNull();
  });

  it("files a set of videos, counting only the ones the folder lacked", async () => {
    const folder = await createFolder("Abs");
    await addVideoToFolder(folder.id, video("v1"));
    const result = await addVideosToFolder(folder.id, [video("v1"), video("v2"), video("v2"), video("v3")]);
    expect(result?.added).toBe(2);
    expect(result?.folder.videos.map((held) => held.id)).toEqual(["v1", "v2", "v3"]);
    const none = await addVideosToFolder(folder.id, [video("v1")]);
    expect(none?.added).toBe(0);
    expect(await addVideosToFolder("missing", [video("v9")])).toBeNull();
  });

  it("removes a video and toggles membership both ways", async () => {
    const folder = await createFolder("Abs");
    await setVideoInFolder(folder.id, video("v1"), true);
    await setVideoInFolder(folder.id, video("v2"), true);
    expect((await getFolderById(folder.id))?.videos.map((held) => held.id)).toEqual(["v1", "v2"]);
    await setVideoInFolder(folder.id, video("v1"), false);
    expect((await getFolderById(folder.id))?.videos.map((held) => held.id)).toEqual(["v2"]);
    await removeVideoFromFolder(folder.id, "v2");
    expect((await getFolderById(folder.id))?.videos).toEqual([]);
  });

  it("keeps each profile's folders to itself", async () => {
    const mine = await createFolder("Day's workouts");
    await addVideoToFolder(mine.id, video("v1"));

    useProfile(profileB);
    expect(await loadFolders()).toEqual([]);
    const other = await createFolder("Someone else's");
    expect((await loadFolders()).map((folder) => folder.id)).toEqual([other.id]);

    useProfile(profileA);
    const folders = await loadFolders();
    expect(folders.map((folder) => folder.id)).toEqual([mine.id]);
    expect(folders[0]?.videos.map((held) => held.id)).toEqual(["v1"]);
  });
});
