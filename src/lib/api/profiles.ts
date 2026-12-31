import { invokeBackend } from "./errors";

// Mirrors the registry records in src-tauri/src/profiles/registry.rs (Android's JSON shape).
export type ProfileColorKey = "blue" | "teal" | "green" | "amber" | "orange" | "red" | "pink" | "purple";
export type ProfileAvatarKind = "initial" | "emoji" | "photo";

export interface ProfileAvatar {
  kind: ProfileAvatarKind | string;
  emoji: string;
  photoVersion: number;
}

export interface Profile {
  id: string;
  name: string;
  colorKey: ProfileColorKey | "" | string;
  avatar: ProfileAvatar;
  createdAt: number;
  splashTone: string;
}

export interface ProfilesView {
  profiles: Profile[];
  /** `data:` URLs of photo avatars, by profile id. */
  photos: Record<string, string>;
  defaultId: string;
  activeId: string;
  maxProfiles: number;
  askWhosWatching: boolean;
}

export interface CopyParts {
  /** Profile setting keys to copy into the new profile. */
  settings: string[];
  subscriptions: boolean;
  recommendations: boolean;
}

export interface NewProfile {
  name: string;
  colorKey: string;
  avatar: ProfileAvatar;
  copy: CopyParts;
}

export const PROFILE_COLOR_KEYS: readonly ProfileColorKey[] = [
  "blue", "teal", "green", "amber", "orange", "red", "pink", "purple",
];

/** Counted in UTF-16 units, as on Android. */
export const PROFILE_NAME_MAX_LENGTH = 24;

export function listProfiles(): Promise<ProfilesView> {
  return invokeBackend<ProfilesView>("profiles_list");
}

/** Whether this launch should ask who's watching; true once per process at most. */
export function takeLaunchProfileQuestion(): Promise<boolean> {
  return invokeBackend<boolean>("profiles_take_launch_question");
}

export function setAskWhosWatching(ask: boolean): Promise<void> {
  return invokeBackend<void>("profiles_set_ask_whos_watching", { ask });
}

export function createProfile(request: NewProfile): Promise<Profile> {
  return invokeBackend<Profile>("profiles_create", { request });
}

export function renameProfile(id: string, name: string): Promise<Profile> {
  return invokeBackend<Profile>("profiles_rename", { id, name });
}

export function setProfileLook(id: string, colorKey: string, avatar: ProfileAvatar): Promise<Profile> {
  return invokeBackend<Profile>("profiles_set_look", { id, colorKey, avatar });
}

export function deleteProfile(id: string): Promise<void> {
  return invokeBackend<void>("profiles_delete", { id });
}

/** Commits to a switch; refused while sync runs or another switch is under way. */
export function prepareProfileSwitch(id: string): Promise<void> {
  return invokeBackend<void>("profiles_prepare_switch", { id });
}

export function cancelProfileSwitch(): Promise<void> {
  return invokeBackend<void>("profiles_cancel_switch");
}

/** Makes the profile active and restarts Flow into it. */
export function finishProfileSwitch(id: string): Promise<void> {
  return invokeBackend<void>("profiles_switch", { id });
}

/**
 * Resets the running profile: the backend leaves a linked group, marks the reset and restarts
 * Flow, which erases the profile's data before it loads. Refused while sync runs or during a
 * switch.
 */
/** With only Default left the reset covers the whole install, downloads only when asked. */
export function resetRunningProfile(deleteDownloads = false): Promise<void> {
  return invokeBackend<void>("profiles_reset", { deleteDownloads });
}

/** "done" or "failed" once, on the first start after a reset. */
export function takeProfileResetOutcome(): Promise<"done" | "failed" | null> {
  return invokeBackend<"done" | "failed" | null>("profiles_take_reset_outcome");
}

/** Keeps a link for the next process while a switch is under way; false if none is. */
export function holdLinkForNextProfile(url: string): Promise<boolean> {
  return invokeBackend<boolean>("profiles_hold_link", { url });
}

/** The link the previous process held during its switch, once. */
export function takeHeldLink(): Promise<string | null> {
  return invokeBackend<string | null>("profiles_take_held_link");
}

/**
 * How a picked picture is framed into the 256 px avatar square: "fill"
 * crops around the focal point (the historical behaviour); "fit" shows
 * the whole picture letterboxed. Zoom 1 is the fit's natural scale.
 */
export interface PhotoFrame {
  fit: "fill" | "fit";
  zoom: number;
  x: number;
  y: number;
}

export const DEFAULT_PHOTO_FRAME: PhotoFrame = { fit: "fill", zoom: 1, x: 0.5, y: 0.5 };

/** Makes the picture at `path` the profile's avatar, framed as chosen. */
export function setProfilePhoto(id: string, path: string, frame: PhotoFrame): Promise<Profile> {
  return invokeBackend<Profile>("profiles_set_photo", { id, path, frame });
}

/** Reframes the profile's kept original picture into a fresh avatar. */
export function setProfilePhotoFrame(id: string, frame: PhotoFrame): Promise<Profile> {
  return invokeBackend<Profile>("profiles_set_photo_frame", { id, frame });
}

/** The framed avatar for a picture file, as a data URL (editor preview). */
export function previewProfilePhotoPath(path: string, frame: PhotoFrame): Promise<string> {
  return invokeBackend<string>("profiles_photo_preview_path", { path, frame });
}

/** The framed avatar for a profile's kept original, as a data URL. */
export function previewProfilePhotoStored(id: string, frame: PhotoFrame): Promise<string> {
  return invokeBackend<string>("profiles_photo_preview_stored", { id, frame });
}

export interface PhotoBrowseEntry {
  path: string;
  name: string;
}

export interface PhotoBrowse {
  folder: string;
  entries: PhotoBrowseEntry[];
}

/** Pictures in a folder for the editor's in-app grid; no folder = Pictures. */
export function browseProfilePhotos(folder?: string): Promise<PhotoBrowse> {
  return invokeBackend<PhotoBrowse>("profiles_photo_browse", { folder: folder ?? null });
}

/** A small thumbnail of a picture file as a data URL, for the grid. */
export function profilePhotoThumbnail(path: string): Promise<string> {
  return invokeBackend<string>("profiles_photo_thumbnail", { path });
}
