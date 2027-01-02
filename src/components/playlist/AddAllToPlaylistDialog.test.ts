import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createPlaylistWithVideos = vi.fn();
const addVideosToPlaylistWithToast = vi.fn();
const loadStoredPlaylists = vi.fn();
vi.mock("../../lib/addVideosToPlaylist", () => ({
  addVideosToPlaylistWithToast: (...args: unknown[]) => addVideosToPlaylistWithToast(...args),
  createPlaylistWithVideos: (...args: unknown[]) => createPlaylistWithVideos(...args),
}));
vi.mock("../../lib/playlistLibrary", () => ({
  loadStoredPlaylists: () => loadStoredPlaylists(),
  storedPlaylistToCardSummary: (playlist: { id: string; name: string; thumbnailUrl?: string | null; videoCountText?: string | null }) => ({
    type: "playlist",
    id: playlist.id,
    title: playlist.name,
    thumbnailUrl: playlist.thumbnailUrl ?? null,
    videoCountText: playlist.videoCountText ?? null,
  }),
  WATCH_LATER_PLAYLIST_ID: "watch-later",
}));

import { getString } from "../../lib/i18n/index";
import { AddAllToPlaylistDialog } from "./AddAllToPlaylistDialog";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("AddAllToPlaylistDialog", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    createPlaylistWithVideos.mockReset();
    addVideosToPlaylistWithToast.mockReset();
    addVideosToPlaylistWithToast.mockResolvedValue(true);
    loadStoredPlaylists.mockReset();
    loadStoredPlaylists.mockResolvedValue([]);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("makes one playlist however many times Create is pressed", async () => {
    let finish!: (made: boolean) => void;
    createPlaylistWithVideos.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
    const loadVideos = async () => [];
    await act(async () => root.render(createElement(AddAllToPlaylistDialog, { loadVideos, onClose: () => undefined })));

    const open = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes(getString("playlist_add_modal_create")))!;
    await act(async () => open.click());
    const name = host.querySelector<HTMLInputElement>("#playlist-form-name")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "New");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const form = host.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(createPlaylistWithVideos).toHaveBeenCalledTimes(1);
    await act(async () => finish(false));
  });

  it("cannot be closed from the backdrop or the X while an add is running", async () => {
    loadStoredPlaylists.mockResolvedValue([
      { id: "t1", name: "Target", source: "Owned", tracks: [] },
    ]);
    let finishLoad!: (videos: never[]) => void;
    const loadVideos = () => new Promise<never[]>((resolve) => { finishLoad = resolve; });
    const onClose = vi.fn();
    await act(async () => root.render(createElement(AddAllToPlaylistDialog, { loadVideos, onClose })));

    const target = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Target"))!;
    await act(async () => target.click());
    // The add is now waiting on the videos to load: the loading text is up
    // and neither way out of the dialog works.
    expect(host.textContent).toContain(getString("playlist_add_all_loading"));
    const backdrop = host.firstElementChild as HTMLElement;
    await act(async () => backdrop.click());
    expect(onClose).not.toHaveBeenCalled();
    const close = host.querySelector<HTMLButtonElement>(`[aria-label="${getString("cancel")}"]`)!;
    expect(close.disabled).toBe(true);

    await act(async () => finishLoad([]));
    await act(async () => undefined);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
