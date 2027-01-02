import { getPlural, getString } from "./i18n/index";
import { addVideosToFolder, createFolder, type StoredFolder } from "./folderLibrary";
import { useUiStore } from "../store/useUiStore";
import type { VideoSummary } from "../types/video";

/** Files `videos` into a folder and says how that went; false when it could not be saved. */
export async function addVideosToFolderWithToast(
  target: Pick<StoredFolder, "id" | "name">,
  videos: VideoSummary[],
): Promise<boolean> {
  const { showToast } = useUiStore.getState();
  try {
    const result = await addVideosToFolder(target.id, videos);
    if (!result) throw new Error("Folder not found");
    showToast({
      variant: result.added > 0 ? "success" : "info",
      message: result.added > 0
        ? getPlural("folder_added", result.added, target.name)
        : getString("folder_already_there", target.name),
      actions: result.added > 0
        ? [{ label: getString("toast_view"), to: `/folder/${target.id}` }]
        : [],
    });
    return true;
  } catch (error) {
    console.error("Failed to add videos to a folder", error);
    showToast({ variant: "error", message: getString("folder_add_failed") });
    return false;
  }
}

/** Makes a folder and files `videos` into it. */
export async function createFolderWithVideos(
  name: string,
  videos: VideoSummary[],
): Promise<boolean> {
  try {
    return await addVideosToFolderWithToast(await createFolder(name), videos);
  } catch (error) {
    console.error("Failed to create a folder", error);
    useUiStore.getState().showToast({ variant: "error", message: getString("folder_add_failed") });
    return false;
  }
}
