import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browseProfilePhotos = vi.fn();
const previewProfilePhotoPath = vi.fn();
const previewProfilePhotoStored = vi.fn();
const profilePhotoThumbnail = vi.fn();
vi.mock("../../lib/api/profiles", () => ({
  browseProfilePhotos: (...args: unknown[]) => browseProfilePhotos(...args),
  previewProfilePhotoPath: (...args: unknown[]) => previewProfilePhotoPath(...args),
  previewProfilePhotoStored: (...args: unknown[]) => previewProfilePhotoStored(...args),
  profilePhotoThumbnail: (...args: unknown[]) => profilePhotoThumbnail(...args),
  DEFAULT_PHOTO_FRAME: { fit: "fill", zoom: 1, x: 0.5, y: 0.5 },
}));
vi.mock("../../lib/dialogs", () => ({
  pickFile: vi.fn(async () => null),
  pickFolder: vi.fn(async () => null),
}));

import { AvatarPhotoPicker } from "./AvatarPhotoPicker";
import type { PhotoFrame } from "../../lib/api/profiles";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Every cell counts as visible at once: thumbnails load immediately.
class FakeObserver {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    this.callback(
      [{ isIntersecting: true, target } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
  unobserve() {}
  disconnect() {}
}
globalThis.IntersectionObserver = FakeObserver as unknown as typeof IntersectionObserver;

const FRAME: PhotoFrame = { fit: "fill", zoom: 1, x: 0.5, y: 0.5 };
const ENTRIES = [
  { path: "/pics/red-dress.jpg", name: "red-dress.jpg" },
  { path: "/pics/cat.png", name: "cat.png" },
];

describe("AvatarPhotoPicker", () => {
  let host: HTMLDivElement;
  let root: Root;
  let onPick: (path: string) => void;
  let onFrameChange: (frame: PhotoFrame) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    onPick = vi.fn<(path: string) => void>();
    onFrameChange = vi.fn<(frame: PhotoFrame) => void>();
    browseProfilePhotos.mockResolvedValue({ folder: "/pics", entries: ENTRIES });
    profilePhotoThumbnail.mockResolvedValue("data:image/jpeg;base64,thumb");
    previewProfilePhotoPath.mockResolvedValue("data:image/webp;base64,framed");
    previewProfilePhotoStored.mockResolvedValue("data:image/webp;base64,framed");
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  async function render(props: Partial<Parameters<typeof AvatarPhotoPicker>[0]> = {}) {
    await act(async () => {
      root.render(
        createElement(AvatarPhotoPicker, {
          colorKey: "red",
          photoPath: null,
          onPick,
          frame: FRAME,
          onFrameChange,
          ...props,
        }),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 220));
    });
  }

  it("shows the folder's pictures as real thumbnails and picks the one she taps", async () => {
    await render();
    expect(browseProfilePhotos).toHaveBeenCalledWith(undefined);
    expect(profilePhotoThumbnail).toHaveBeenCalledWith("/pics/red-dress.jpg");
    expect(profilePhotoThumbnail).toHaveBeenCalledWith("/pics/cat.png");
    const cell = host.querySelector<HTMLButtonElement>('button[aria-label="red-dress.jpg"]');
    expect(cell).not.toBeNull();
    expect(cell?.querySelector("img")?.getAttribute("src")).toBe("data:image/jpeg;base64,thumb");
    await act(async () => {
      cell?.click();
    });
    expect(onPick).toHaveBeenCalledWith("/pics/red-dress.jpg");
  });

  it("previews a picked picture through the backend render and routes fit changes", async () => {
    await render({ photoPath: "/pics/red-dress.jpg" });
    expect(previewProfilePhotoPath).toHaveBeenCalledWith("/pics/red-dress.jpg", FRAME);
    const preview = host.querySelector<HTMLImageElement>('img[src="data:image/webp;base64,framed"]');
    expect(preview).not.toBeNull();

    const whole = [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Show the whole picture"),
    );
    expect(whole).toBeDefined();
    await act(async () => {
      whole?.click();
    });
    expect(onFrameChange).toHaveBeenCalledWith({ ...FRAME, fit: "fit" });
  });

  it("routes zoom slider moves into the framing", async () => {
    await render({ photoPath: "/pics/red-dress.jpg" });
    const zoom = host.querySelector<HTMLInputElement>('input[type="range"][aria-label="Zoom"]');
    expect(zoom).not.toBeNull();
    await act(async () => {
      if (zoom) {
        // React tracks input values itself; go through the prototype
        // setter so the change registers as a real edit.
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
        setter?.call(zoom, "0.5");
        zoom.dispatchEvent(new window.Event("input", { bubbles: true }));
      }
    });
    expect(onFrameChange).toHaveBeenCalledWith({ ...FRAME, zoom: 0.5 });
  });

  it("previews an existing photo from the kept original when nothing new is picked", async () => {
    await render({ profileId: "p1", existingPhoto: "data:image/webp;base64,old" });
    expect(previewProfilePhotoStored).toHaveBeenCalledWith("p1", FRAME);
    expect(previewProfilePhotoPath).not.toHaveBeenCalled();
  });
});
