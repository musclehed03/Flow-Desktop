import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createFolderWithVideos = vi.fn();
const addVideosToFolderWithToast = vi.fn();
const heldFolders: unknown[] = [];
vi.mock("../../lib/addVideosToFolder", () => ({
  addVideosToFolderWithToast: (...args: unknown[]) => addVideosToFolderWithToast(...args),
  createFolderWithVideos: (...args: unknown[]) => createFolderWithVideos(...args),
}));
vi.mock("../../lib/folderLibrary", () => ({ loadFolders: async () => heldFolders }));

import { getString } from "../../lib/i18n/index";
import { AddAllToFolderDialog } from "./AddAllToFolderDialog";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const video = { id: "v1", title: "Ab workout" } as never;

describe("AddAllToFolderDialog", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    createFolderWithVideos.mockReset();
    addVideosToFolderWithToast.mockReset();
    heldFolders.length = 0;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("makes one folder however many times Create is pressed", async () => {
    let finish!: (made: boolean) => void;
    createFolderWithVideos.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
    const loadVideos = async () => [video];
    await act(async () => root.render(createElement(AddAllToFolderDialog, { loadVideos, onClose: () => undefined })));

    const open = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes(getString("folder_add_modal_create")))!;
    await act(async () => open.click());
    const name = host.querySelector<HTMLInputElement>("#folder-form-name")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Workouts");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const form = host.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(createFolderWithVideos).toHaveBeenCalledTimes(1);
    expect(createFolderWithVideos).toHaveBeenCalledWith("Workouts", [video]);
    await act(async () => finish(false));
  });

  it("files the loaded videos into the folder that is picked, then closes", async () => {
    const folder = { id: "folder-1", name: "Rolling", videos: [], createdAt: "2027-01-01T00:00:00.000Z" };
    heldFolders.push(folder);
    addVideosToFolderWithToast.mockResolvedValue(true);
    const onClose = vi.fn();
    const loadVideos = async () => [video];
    await act(async () => root.render(createElement(AddAllToFolderDialog, { loadVideos, onClose })));

    const row = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Rolling"))!;
    await act(async () => row.click());
    expect(addVideosToFolderWithToast).toHaveBeenCalledWith(folder, [video]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
