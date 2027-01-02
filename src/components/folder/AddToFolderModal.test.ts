import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const setVideoInFolder = vi.fn();
const video = { id: "v1", title: "Ab workout" };
const heldFolders = [
  { id: "folder-1", name: "Ab Workouts", videos: [video], createdAt: "2027-01-01T00:00:00.000Z" },
  { id: "folder-2", name: "Rolling", videos: [], createdAt: "2027-01-01T00:00:00.000Z" },
];
vi.mock("../../lib/folderLibrary", () => ({
  FOLDER_LIBRARY_UPDATED_EVENT: "flow:folder-library-updated",
  loadFolders: async () => heldFolders,
  setVideoInFolder: (...args: [string, unknown, boolean]) => setVideoInFolder(...args),
  createFolder: vi.fn(async () => heldFolders[1]),
  addVideoToFolder: vi.fn(async () => heldFolders[1]),
}));

import { getString } from "../../lib/i18n/index";
import { useFolderModalStore } from "../../store/useFolderModalStore";
import { AddToFolderModal } from "./AddToFolderModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

describe("AddToFolderModal", () => {
  beforeEach(() => {
    setVideoInFolder.mockReset();
    setVideoInFolder.mockImplementation(async (folderId: string, picked: typeof video, saved: boolean) => ({
      ...heldFolders.find((held) => held.id === folderId)!,
      videos: saved ? [picked] : [],
    }));
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    useFolderModalStore.setState({ addTarget: video as never });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    useFolderModalStore.setState({ addTarget: null });
  });

  it("lists every folder, marking the one that already holds the video", async () => {
    await act(async () => root.render(createElement(AddToFolderModal)));
    const rows = [...host.querySelectorAll("button")].filter((button) =>
      ["Ab Workouts", "Rolling"].some((name) => button.textContent?.includes(name)),
    );
    expect(rows).toHaveLength(2);
    const held = rows.find((button) => button.textContent?.includes("Ab Workouts"))!;
    const open = rows.find((button) => button.textContent?.includes("Rolling"))!;
    expect(held.getAttribute("aria-pressed")).toBe("true");
    expect(open.getAttribute("aria-pressed")).toBe("false");
    expect(host.textContent).toContain(getString("folder_save_modal_title"));
  });

  it("files the video into a folder that does not hold it yet, and takes it out of one that does", async () => {
    await act(async () => root.render(createElement(AddToFolderModal)));
    const open = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Rolling"))!;
    await act(async () => open.click());
    expect(setVideoInFolder).toHaveBeenCalledWith("folder-2", video, true);

    const held = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Ab Workouts"))!;
    await act(async () => held.click());
    expect(setVideoInFolder).toHaveBeenCalledWith("folder-1", video, false);
  });
});
