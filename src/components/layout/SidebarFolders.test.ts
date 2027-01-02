import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createFolder = vi.fn(async (name: string) => ({ id: "folder-new", name, videos: [], createdAt: "2027-01-01T00:00:00.000Z" }));
const deleteFolder = vi.fn(async (_id: string) => undefined);
const heldFolders = [
  { id: "folder-1", name: "Ab Workouts", videos: [], createdAt: "2027-01-01T00:00:00.000Z" },
  { id: "folder-2", name: "Rolling", videos: [], createdAt: "2027-01-01T00:00:00.000Z" },
];
vi.mock("../../lib/folderLibrary", () => ({
  FOLDER_LIBRARY_UPDATED_EVENT: "flow:folder-library-updated",
  loadFolders: async () => heldFolders,
  createFolder: (...args: [string]) => createFolder(...args),
  renameFolder: vi.fn(async () => null),
  deleteFolder: (...args: [string]) => deleteFolder(...args),
}));
vi.mock("../../lib/dialogs", () => ({ confirmAction: async () => true }));

import { getString } from "../../lib/i18n/index";
import { SidebarFolders } from "./SidebarFolders";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

function setInputValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function allButtons(): HTMLButtonElement[] {
  return [...document.body.querySelectorAll("button")] as HTMLButtonElement[];
}

describe("SidebarFolders", () => {
  beforeEach(() => {
    createFolder.mockClear();
    deleteFolder.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  async function renderRail() {
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(SidebarFolders)));
    });
  }

  it("shows the Folders entry, every folder by name, and a New folder row", async () => {
    await renderRail();
    const hrefs = [...host.querySelectorAll("a")].map((link) => link.getAttribute("href"));
    expect(hrefs).toContain("/folders");
    expect(hrefs).toContain("/folder/folder-1");
    expect(hrefs).toContain("/folder/folder-2");
    expect(host.textContent).toContain("Ab Workouts");
    expect(host.textContent).toContain("Rolling");
    expect(host.textContent).toContain(getString("folder_new"));
  });

  it("creates a folder from the New folder row", async () => {
    await renderRail();
    const row = allButtons().find((button) => button.textContent?.includes(getString("folder_new")) && host.contains(button))!;
    await act(async () => row.click());
    const name = host.querySelector<HTMLInputElement>("#folder-form-name")!;
    expect(name).not.toBeNull();
    await act(async () => setInputValue(name, "Morning mobility"));
    const form = host.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(createFolder).toHaveBeenCalledWith("Morning mobility");
  });

  it("deletes a folder from its right-click menu, after the confirm", async () => {
    await renderRail();
    const link = host.querySelector<HTMLAnchorElement>('a[href="/folder/folder-1"]')!;
    await act(async () => {
      link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    const del = allButtons().find((button) => button.textContent?.trim() === getString("delete"))!;
    expect(del).toBeDefined();
    await act(async () => del.click());
    expect(deleteFolder).toHaveBeenCalledWith("folder-1");
  });

  it("opens the rename form from the right-click menu, filled with the current name", async () => {
    await renderRail();
    const link = host.querySelector<HTMLAnchorElement>('a[href="/folder/folder-2"]')!;
    await act(async () => {
      link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    const rename = allButtons().find((button) => button.textContent?.trim() === getString("rename"))!;
    expect(rename).toBeDefined();
    await act(async () => rename.click());
    const name = document.body.querySelector<HTMLInputElement>("#folder-form-name")!;
    expect(name).not.toBeNull();
    expect(name.value).toBe("Rolling");
  });
});
