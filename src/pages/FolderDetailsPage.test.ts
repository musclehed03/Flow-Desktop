import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const setQueue = vi.fn();
const removeVideoFromFolder = vi.fn(async (_folderId: string, _videoId: string) => null);
const folder = {
  id: "folder-1",
  name: "Ab Workouts",
  videos: [
    { id: "v1", title: "Core burner" },
    { id: "v2", title: "Plank party" },
  ],
  createdAt: "2027-01-01T00:00:00.000Z",
};
vi.mock("../lib/folderLibrary", () => ({
  FOLDER_LIBRARY_UPDATED_EVENT: "flow:folder-library-updated",
  getFolderById: async () => folder,
  removeVideoFromFolder: (...args: [string, string]) => removeVideoFromFolder(...args),
  renameFolder: vi.fn(async () => null),
  deleteFolder: vi.fn(async () => undefined),
}));
vi.mock("../lib/dialogs", () => ({ confirmAction: async () => true }));
vi.mock("../store/usePlayerStore", () => ({
  usePlayerStore: (selector: (state: { setQueue: typeof setQueue }) => unknown) => selector({ setQueue }),
}));
vi.mock("../lib/mixedMediaQueue", () => ({
  useMixedMediaQueueStore: (selector: (state: { start: () => void }) => unknown) => selector({ start: () => undefined }),
}));
vi.mock("../components/video/VideoCard", () => ({
  VideoCard: (props: {
    video: { id: string; title: string };
    onPlay: (video: { id: string; title: string }) => void;
    removeFromPlaylist?: { label: string; onRemove: (video: { id: string; title: string }) => void };
  }) =>
    createElement(
      "div",
      null,
      createElement("span", null, props.video.title),
      createElement(
        "button",
        { type: "button", onClick: () => props.onPlay(props.video) },
        `play-${props.video.id}`,
      ),
      props.removeFromPlaylist
        ? createElement(
            "button",
            { type: "button", onClick: () => props.removeFromPlaylist!.onRemove(props.video) },
            props.removeFromPlaylist.label,
          )
        : null,
    ),
}));

import { getString } from "../lib/i18n/index";
import FolderDetailsPage from "./FolderDetailsPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let currentPath = "";
function PathProbe() {
  const location = useLocation();
  useEffect(() => {
    currentPath = location.pathname;
  }, [location]);
  return null;
}

let host: HTMLDivElement;
let root: Root;

describe("FolderDetailsPage", () => {
  beforeEach(() => {
    setQueue.mockClear();
    removeVideoFromFolder.mockClear();
    currentPath = "";
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  async function renderPage(initialEntries: string[], initialIndex: number) {
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries, initialIndex },
          createElement(PathProbe),
          createElement(
            Routes,
            null,
            createElement(Route, { path: "/folder/:folderId", element: createElement(FolderDetailsPage) }),
            createElement(Route, { path: "/folders", element: createElement("div", null, "all folders") }),
            createElement(Route, { path: "/watch/:videoId", element: createElement("div", null, "watching") }),
          ),
        ),
      );
    });
  }

  it("renders the folder's name and every filed video", async () => {
    await renderPage(["/folder/folder-1"], 0);
    expect(host.textContent).toContain("Ab Workouts");
    expect(host.textContent).toContain("Core burner");
    expect(host.textContent).toContain("Plank party");
  });

  it("plays from the folder as one queue starting at the picked video", async () => {
    await renderPage(["/folder/folder-1"], 0);
    const play = [...host.querySelectorAll("button")].find((button) => button.textContent === "play-v2")!;
    await act(async () => play.click());
    expect(setQueue).toHaveBeenCalledWith(folder.videos, 1);
    expect(currentPath).toBe("/watch/v2");
  });

  it("takes a video out of the folder from its card", async () => {
    await renderPage(["/folder/folder-1"], 0);
    const remove = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === getString("folder_remove_video"),
    )!;
    await act(async () => remove.click());
    expect(removeVideoFromFolder).toHaveBeenCalledWith("folder-1", "v1");
  });

  it("backs out to where you were from the back control up top", async () => {
    await renderPage(["/folders", "/folder/folder-1"], 1);
    expect(currentPath).toBe("/folder/folder-1");
    const back = host.querySelector<HTMLButtonElement>(`button[aria-label="${getString("topbar_back")}"]`)!;
    expect(back).not.toBeNull();
    await act(async () => back.click());
    expect(currentPath).toBe("/folders");
  });
});
