import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Folder, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import {
  FOLDER_LIBRARY_UPDATED_EVENT,
  createFolder,
  deleteFolder,
  loadFolders,
  renameFolder,
  type StoredFolder,
} from "../lib/folderLibrary";
import { confirmAction } from "../lib/dialogs";
import { getPlural, getString } from "../lib/i18n/index";
import { useGridStyle } from "../lib/useGridColumns";
import { Button } from "../components/ui/Button";
import { FolderFormDialog } from "../components/folder/FolderFormDialog";

/** Every folder of yours: make one, rename one, delete one, or open one and pick a video. */
export default function Folders() {
  const [folders, setFolders] = useState<StoredFolder[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<StoredFolder | null>(null);
  const navigate = useNavigate();
  const gridStyle = useGridStyle({ gapRem: 1.5 });

  const load = useCallback(() => {
    void loadFolders()
      .then(setFolders)
      .catch((error) => {
        console.warn("Failed to load folders", error);
        setFolders([]);
      });
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(FOLDER_LIBRARY_UPDATED_EVENT, load);
    return () => window.removeEventListener(FOLDER_LIBRARY_UPDATED_EVENT, load);
  }, [load]);

  const handleDelete = (folder: StoredFolder) => {
    void (async () => {
      const confirmed = await confirmAction({
        title: getString("folder_delete_title"),
        message: getString("folder_delete_body"),
        confirmLabel: getString("delete"),
        destructive: true,
      });
      if (confirmed) await deleteFolder(folder.id);
    })();
  };

  return (
    <div className="mx-auto w-full max-w-[2200px] p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Folder className="h-7 w-7 text-chrome-neutral-200" />
        <h1 className="text-2xl font-bold text-chrome-neutral-100">{getString("folders_title")}</h1>
        <div className="ms-auto">
          <Button onClick={() => setCreating(true)}>
            <Plus size={18} />
            {getString("folder_new")}
          </Button>
        </div>
      </div>

      {folders === null ? (
        <div className="flex flex-col items-center justify-center py-32">
          <Loader2 className="h-9 w-9 animate-spin text-[var(--color-primary)]" />
        </div>
      ) : folders.length === 0 ? (
        <div className="mt-8 flex flex-col items-center justify-center rounded-2xl border border-dashed border-chrome-neutral-800 bg-surface-container-low p-10 text-center">
          <Folder className="mb-4 h-12 w-12 text-chrome-neutral-700" />
          <h3 className="font-bold text-chrome-neutral-300">{getString("folder_empty_title")}</h3>
          <p className="mt-1 max-w-sm text-sm text-chrome-neutral-500">{getString("folder_empty_body")}</p>
        </div>
      ) : (
        <div className="flow-grid mt-6 gap-y-6" style={gridStyle}>
          {folders.map((folder) => (
            <div
              key={folder.id}
              role="button"
              tabIndex={0}
              onClick={() => navigate(`/folder/${folder.id}`)}
              onKeyDown={(event) => {
                if (event.key === "Enter") navigate(`/folder/${folder.id}`);
              }}
              className="group cursor-pointer rounded-2xl border border-outline-soft bg-surface-container-low p-5 transition-colors hover:bg-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <div className="flex items-start gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-surface-container-high text-chrome-neutral-200">
                  <Folder size={24} />
                </span>
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="line-clamp-2 font-semibold text-chrome-neutral-100">{folder.name}</span>
                  <span className="mt-0.5 block text-sm text-chrome-neutral-500">
                    {getPlural("folder_video_count", folder.videos.length)}
                  </span>
                </span>
                <span className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    aria-label={getString("folder_rename")}
                    title={getString("folder_rename")}
                    onClick={(event) => {
                      event.stopPropagation();
                      setRenaming(folder);
                    }}
                    className="rounded-full p-2 text-chrome-neutral-400 transition-colors hover:bg-surface-container-high hover:text-chrome-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label={getString("delete")}
                    title={getString("delete")}
                    onClick={(event) => {
                      event.stopPropagation();
                      handleDelete(folder);
                    }}
                    className="rounded-full p-2 text-chrome-neutral-400 transition-colors hover:bg-surface-container-high hover:text-chrome-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Trash2 size={16} />
                  </button>
                </span>
              </div>
              {folder.videos[0] && (
                <p dir="auto" className="mt-3 line-clamp-1 text-sm text-chrome-neutral-500">
                  {folder.videos[0].title}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {creating && (
        <FolderFormDialog
          title={getString("folder_new")}
          confirmLabel={getString("folder_create")}
          onSubmit={async (name) => {
            await createFolder(name);
            setCreating(false);
          }}
          onCancel={() => setCreating(false)}
        />
      )}
      {renaming && (
        <FolderFormDialog
          title={getString("folder_rename")}
          confirmLabel={getString("rename")}
          initialName={renaming.name}
          onSubmit={async (name) => {
            await renameFolder(renaming.id, name);
            setRenaming(null);
          }}
          onCancel={() => setRenaming(null)}
        />
      )}
    </div>
  );
}
