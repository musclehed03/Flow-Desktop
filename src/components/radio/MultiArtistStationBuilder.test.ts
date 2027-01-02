import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({ library: vi.fn(), catalog: vi.fn(), start: vi.fn() }));
// The builder reads its strings through getString against the real
// src/lib/i18n/strings.json, so no i18n mock is needed here.
vi.mock("../../lib/multiArtistSearch", () => ({
  fetchLibraryArtists: mocks.library,
  searchCatalogArtists: mocks.catalog,
}));
vi.mock("../../store/useMusicPlayerStore", () => ({
  useMusicPlayerStore: { getState: () => ({ startMultiArtistStation: mocks.start }) },
}));

import { MultiArtistStationBuilder } from "./MultiArtistStationBuilder";

const artist = (id: string, title: string) => ({ id, title, thumbnail: null, channelId: null });

describe("MultiArtistStationBuilder", () => {
  let host: HTMLDivElement;
  let root: Root;

  const render = () => act(() => root.render(createElement(MultiArtistStationBuilder)));
  const buttonNamed = (text: string) =>
    [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes(text));
  const setInput = (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    mocks.library.mockResolvedValue([artist("a", "Alpha"), artist("b", "Beta")]);
    mocks.catalog.mockResolvedValue([]);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.clearAllMocks();
  });

  it("lists library artists, adds roots, and starts the station with them", async () => {
    render();
    await act(async () => { buttonNamed("New multi-artist station")?.click(); });
    expect(host.textContent).toContain("Alpha");
    expect(host.textContent).toContain("Beta");
    await act(async () => { buttonNamed("Alpha")?.click(); });
    await act(async () => { buttonNamed("Beta")?.click(); });
    expect(host.textContent).toContain("Alpha");
    await act(async () => { buttonNamed("Start station")?.click(); });
    expect(mocks.start).toHaveBeenCalledWith([artist("a", "Alpha"), artist("b", "Beta")]);
  });

  it("searches the catalog and merges results with the library", async () => {
    mocks.catalog.mockResolvedValue([artist("c", "Gamma")]);
    render();
    await act(async () => { buttonNamed("New multi-artist station")?.click(); });
    const input = host.querySelector("input")!;
    await act(async () => { setInput(input, "gam"); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    expect(mocks.catalog).toHaveBeenCalledWith("gam");
    expect(host.textContent).toContain("Gamma");
  });

  it("disables Start with no roots selected", async () => {
    render();
    await act(async () => { buttonNamed("New multi-artist station")?.click(); });
    expect(buttonNamed("Start station")?.disabled).toBe(true);
  });

  it("keeps the search and marks a picked artist added where it sits", async () => {
    mocks.catalog.mockResolvedValue([artist("g", "Gamma"), artist("h", "Gamut")]);
    render();
    await act(async () => { buttonNamed("New multi-artist station")?.click(); });
    const input = host.querySelector("input")!;
    const focusSpy = vi.spyOn(input, "focus");
    await act(async () => { setInput(input, "gam"); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    const rowFor = (title: string) =>
      [...host.querySelectorAll<HTMLButtonElement>("ul li button")].find((button) => button.textContent?.includes(title));
    await act(async () => { rowFor("Gamma")?.click(); });
    // The click paints at once, in place: the search is untouched, the row
    // stays where it was as a disabled Added row, and refocusing the search
    // box does not scroll the page to it.
    expect(input.value).toBe("gam");
    const gammaRow = rowFor("Gamma")!;
    expect(gammaRow.disabled).toBe(true);
    expect(gammaRow.textContent).toContain("Added");
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    // A second pick from the same results needs no retyping, and clicking
    // the added row again cannot add it twice.
    await act(async () => { gammaRow.click(); });
    await act(async () => { rowFor("Gamut")?.click(); });
    await act(async () => { buttonNamed("Start station")?.click(); });
    expect(mocks.start).toHaveBeenCalledWith([artist("g", "Gamma"), artist("h", "Gamut")]);
  });

  it("does not flash the library-empty message after adding the only match", async () => {
    mocks.library.mockResolvedValue([artist("a", "Alpha")]);
    render();
    await act(async () => { buttonNamed("New multi-artist station")?.click(); });
    const input = host.querySelector("input")!;
    await act(async () => { setInput(input, "alp"); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    await act(async () => { buttonNamed("Alpha")?.click(); });
    expect(host.textContent).not.toContain("No library artists yet");
    expect(host.textContent).not.toContain("No artists found");
    const row = [...host.querySelectorAll<HTMLButtonElement>("ul li button")].find((button) => button.textContent?.includes("Alpha"))!;
    expect(row.disabled).toBe(true);
    expect(row.textContent).toContain("Added");
  });

  it("shows a searching status while the catalog request is in flight", async () => {
    let resolveCatalog!: (artists: ReturnType<typeof artist>[]) => void;
    mocks.catalog.mockImplementation(
      () => new Promise<ReturnType<typeof artist>[]>((resolve) => { resolveCatalog = resolve; }),
    );
    render();
    await act(async () => { buttonNamed("New multi-artist station")?.click(); });
    const input = host.querySelector("input")!;
    await act(async () => { setInput(input, "shawn"); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    const statuses = () => [...host.querySelectorAll("[role='status']")].map((el) => el.textContent);
    expect(statuses()).toContain("Searching…");
    expect(host.querySelector("ul")?.getAttribute("aria-busy")).toBe("true");
    await act(async () => { resolveCatalog([]); });
    expect(statuses()).not.toContain("Searching…");
  });
});
