import { beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_PHOTO_FRAME, type PhotoFrame } from "../api/profiles";
import {
  AVATAR_FRAME_KEY,
  clampPhotoFrame,
  parsePhotoFrame,
  photoFramesEqual,
  readPhotoFrame,
  writePhotoFrame,
} from "./avatarFrame";

describe("avatarFrame", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("clamps framing values into the ranges the backend renders", () => {
    expect(clampPhotoFrame({ fit: "fit", zoom: 99, x: -1, y: 2 })).toEqual({ fit: "fit", zoom: 4, x: 0, y: 1 });
    expect(clampPhotoFrame({ fit: "fill", zoom: 0.01, x: 0.5, y: 0.5 }).zoom).toBe(0.2);
    expect(clampPhotoFrame({ fit: "weird" as PhotoFrame["fit"], zoom: Number.NaN, x: 0.5, y: 0.5 })).toEqual(
      DEFAULT_PHOTO_FRAME,
    );
  });

  it("parses stored framing and falls back to the default on junk", () => {
    expect(parsePhotoFrame(null)).toEqual(DEFAULT_PHOTO_FRAME);
    expect(parsePhotoFrame("not json")).toEqual(DEFAULT_PHOTO_FRAME);
    expect(parsePhotoFrame(JSON.stringify({ fit: "fit", zoom: 1.5, x: 0.25, y: 0.75 }))).toEqual({
      fit: "fit",
      zoom: 1.5,
      x: 0.25,
      y: 0.75,
    });
    expect(parsePhotoFrame(JSON.stringify({ fit: "fit" }))).toEqual({ fit: "fit", zoom: 1, x: 0.5, y: 0.5 });
  });

  it("round-trips a framing through the profile's storage key", () => {
    const frame: PhotoFrame = { fit: "fit", zoom: 0.8, x: 0.5, y: 0.35 };
    writePhotoFrame("study", false, frame);
    expect(localStorage.getItem(`p:study:${AVATAR_FRAME_KEY}`)).not.toBeNull();
    expect(readPhotoFrame("study", false)).toEqual(frame);
    // Another profile does not see it.
    expect(readPhotoFrame("other", false)).toEqual(DEFAULT_PHOTO_FRAME);
  });

  it("stores Default's framing under the bare key", () => {
    const frame: PhotoFrame = { fit: "fill", zoom: 2, x: 0.4, y: 0.5 };
    writePhotoFrame("d", true, frame);
    expect(localStorage.getItem(AVATAR_FRAME_KEY)).not.toBeNull();
    expect(localStorage.getItem(`p:d:${AVATAR_FRAME_KEY}`)).toBeNull();
    expect(readPhotoFrame("d", true)).toEqual(frame);
  });

  it("compares frames by value", () => {
    expect(photoFramesEqual(DEFAULT_PHOTO_FRAME, { ...DEFAULT_PHOTO_FRAME })).toBe(true);
    expect(photoFramesEqual(DEFAULT_PHOTO_FRAME, { ...DEFAULT_PHOTO_FRAME, zoom: 1.1 })).toBe(false);
    expect(photoFramesEqual(DEFAULT_PHOTO_FRAME, { ...DEFAULT_PHOTO_FRAME, fit: "fit" })).toBe(false);
  });
});
