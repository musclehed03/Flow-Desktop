import { useEffect, useRef, useState } from "react";
import { Folder, Plus, X } from "lucide-react";
import { addVideosToFolderWithToast, createFolderWithVideos } from "../../lib/addVideosToFolder";
import { getString } from "../../lib/i18n/index";
import { loadFolders, type StoredFolder } from "../../lib/folderLibrary";
import { useUiStore } from "../../store/useUiStore";
import type { VideoSummary } from "../../types/video";
import { FolderChoiceCard } from "./FolderChoiceCard";
import { FolderFormDialog } from "./FolderFormDialog";

interface AddAllToFolderDialogProps {
  title?: string;
  loadVideos: () => Promise<VideoSummary[]>;
  onClose: () => void;
}

/** Picks one of your folders, or makes one, to file a set of videos into. */
export function AddAllToFolderDialog({
  title,
  loadVideos,
  onClose,
}: AddAllToFolderDialogProps) {
  const [folders, setFolders] = useState<StoredFolder[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const adding = useRef(false);

  useEffect(() => {
    let current = true;
    void loadFolders()
      .then((loaded) => {
        if (current) setFolders(loaded);
      })
      .catch((error) => {
        console.warn("Failed to load folders", error);
        if (current) setFolders([]);
      });
    return () => {
      current = false;
    };
  }, []);

  const addTo = async (add: (videos: VideoSummary[]) => Promise<boolean>) => {
    if (adding.current) return;
    adding.current = true;
    setBusy(true);
    try {
      if (await add(await loadVideos())) onClose();
    } catch (error) {
      console.error("Failed to read the videos", error);
      useUiStore.getState().showToast({ variant: "error", message: getString("folder_add_failed") });
    } finally {
      adding.current = false;
      setBusy(false);
    }
  };

  if (creating) {
    return (
      <FolderFormDialog
        title={getString("folder_add_modal_create")}
        confirmLabel={getString("folder_create")}
        onSubmit={(name) => addTo((videos) => createFolderWithVideos(name, videos))}
        onCancel={() => setCreating(false)}
      />
    );
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-chrome-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-outline-soft bg-surface-container p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-lg font-bold text-chrome-neutral-100">{title ?? getString("folder_save_modal_title")}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={getString("cancel")}
            className="shrink-0 rounded-full p-1.5 text-chrome-neutral-400 transition-colors hover:bg-surface-container-high hover:text-chrome-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <X size={18} />
          </button>
        </div>

        {busy ? (
          <p className="mt-4 text-sm text-chrome-neutral-400">{getString("folder_add_all_loading")}</p>
        ) : (
          <>
            <div className="mt-4 max-h-72 space-y-1 overflow-y-auto">
              {(folders ?? []).map((folder) => (
                <FolderChoiceCard
                  key={folder.id}
                  folder={folder}
                  onClick={() => void addTo((videos) => addVideosToFolderWithToast(folder, videos))}
                />
              ))}
              {folders !== null && folders.length === 0 && (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-chrome-neutral-800 px-4 py-8 text-center">
                  <Folder className="h-6 w-6 text-chrome-neutral-600" />
                  <p className="text-sm text-chrome-neutral-500">{getString("folder_add_modal_empty")}</p>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="mt-3 flex w-full items-center gap-3 rounded-lg p-2 text-start text-sm font-medium text-[var(--color-primary)] transition-colors hover:bg-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-surface-container-high">
                <Plus size={18} />
              </span>
              {getString("folder_add_modal_create")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
