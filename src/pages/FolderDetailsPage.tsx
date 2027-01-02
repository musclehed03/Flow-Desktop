import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Folder, Loader2, Pencil, Play, Trash2 } from "lucide-react";
import {
  FOLDER_LIBRARY_UPDATED_EVENT,
  deleteFolder,
  getFolderById,
  removeVideoFromFolder,
  renameFolder,
  type StoredFolder,
} from "../lib/folderLibrary";
import { confirmAction } from "../lib/dialogs";
import { getPlural, getString } from "../lib/i18n/index";
import { useGridStyle } from "../lib/useGridColumns";
import { usePlayerStore } from "../store/usePlayerStore";
import { useMixedMediaQueueStore } from "../lib/mixedMediaQueue";
import { Button } from "../components/ui/Button";
import { IconButton } from "../components/ui/IconButton";
import { VideoCard } from "../components/video/VideoCard";
import { FolderFormDialog } from "../components/folder/FolderFormDialog";
import type { VideoSummary } from "../types/video";

/**
 * One folder's videos, shown to pick from. A folder is a filing cabinet, not a playlist:
 * no order is promised and nothing here reorders — Play all just starts at the top.
 */
export default function FolderDetailsPage() {
  const { folderId } = useParams<{ folderId: string }>();
  const navigate = useNavigate();
  const setQueue = usePlayerStore((state) => state.setQueue);
  const startMixedQueue = useMixedMediaQueueStore((state) => state.start);
  const [folder, setFolder] = useState<StoredFolder | null | undefined>(undefined);
  const [renaming, setRenaming] = useState(false);
  const gridStyle = useGridStyle({ gapRem: 1.5 });

  const load = useCallback(() => {
    if (!folderId) return;
    void getFolderById(folderId)
      .then(setFolder)
      .catch((error) => {
        console.warn("Failed to load the folder", error);
        setFolder(null);
      });
  }, [folderId]);

  useEffect(() => {
    setFolder(undefined);
    load();
    window.addEventListener(FOLDER_LIBRARY_UPDATED_EVENT, load);
    return () => window.removeEventListener(FOLDER_LIBRARY_UPDATED_EVENT, load);
  }, [load]);

  const playFromFolder = (videos: VideoSummary[], startIndex: number) => {
    const first = videos[startIndex];
    if (!first) return;
    if (videos.some((item) => item.mediaKind === "music")) {
      startMixedQueue(videos, startIndex);
      return;
    }
    setQueue(videos, startIndex);
    navigate(`/watch/${first.id}`);
  };

  const handleDelete = () => {
    if (!folder) return;
    void (async () => {
      const confirmed = await confirmAction({
        title: getString("folder_delete_title"),
        message: getString("folder_delete_body"),
        confirmLabel: getString("delete"),
        destructive: true,
      });
      if (!confirmed) return;
      await deleteFolder(folder.id);
      navigate("/folders");
    })();
  };

  if (folder === undefined) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4">
        <Loader2 className="animate-spin text-[var(--color-primary)]" size={36} />
      </div>
    );
  }

  if (folder === null) {
    return (
      <div className="mx-auto w-full max-w-[2200px] p-4 sm:p-6">
        <div className="mt-8 flex flex-col items-center justify-center rounded-2xl border border-dashed border-chrome-neutral-800 bg-surface-container-low p-10 text-center">
          <Folder className="mb-4 h-12 w-12 text-chrome-neutral-700" />
          <h3 className="font-bold text-chrome-neutral-300">{getString("folder_not_found")}</h3>
          <div className="mt-4">
            <Button onClick={() => navigate("/folders")}>{getString("folders_title")}</Button>
          </div>
        </div>
      </div>
    );
  }

  const videos = folder.videos;

  return (
    <div className="mx-auto w-full max-w-[2200px] p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <IconButton
          title={getString("topbar_back")}
          aria-label={getString("topbar_back")}
          onClick={() => navigate(-1)}
          className="text-chrome-neutral-300 hover:text-chrome-neutral-100"
        >
          <ArrowLeft className="rtl:-scale-x-100" />
        </IconButton>
        <Folder className="h-7 w-7 shrink-0 text-chrome-neutral-200" />
        <div className="min-w-0">
          <h1 dir="auto" className="line-clamp-1 text-2xl font-bold text-chrome-neutral-100">{folder.name}</h1>
          <p className="text-sm text-chrome-neutral-500">{getPlural("folder_video_count", videos.length)}</p>
        </div>
        <div className="ms-auto flex items-center gap-2">
          <Button
            onClick={() => playFromFolder(videos, 0)}
            disabled={videos.length === 0}
          >
            <Play size={18} />
            {getString("folder_play_all")}
          </Button>
          <IconButton
            title={getString("folder_rename")}
            aria-label={getString("folder_rename")}
            onClick={() => setRenaming(true)}
            className="text-chrome-neutral-300 hover:text-chrome-neutral-100"
          >
            <Pencil size={18} />
          </IconButton>
          <IconButton
            title={getString("delete")}
            aria-label={getString("delete")}
            onClick={handleDelete}
            className="text-chrome-neutral-300 hover:text-chrome-red-400"
          >
            <Trash2 size={18} />
          </IconButton>
        </div>
      </div>

      {videos.length === 0 ? (
        <div className="mt-8 flex flex-col items-center justify-center rounded-2xl border border-dashed border-chrome-neutral-800 bg-surface-container-low p-10 text-center">
          <Folder className="mb-4 h-12 w-12 text-chrome-neutral-700" />
          <h3 className="font-bold text-chrome-neutral-300">{getString("folder_no_videos_title")}</h3>
          <p className="mt-1 max-w-sm text-sm text-chrome-neutral-500">{getString("folder_no_videos_body")}</p>
        </div>
      ) : (
        <div className="flow-grid mt-6 gap-y-6" style={gridStyle}>
          {videos.map((video) => (
            <VideoCard
              key={video.id}
              video={video}
              variant="grid"
              onPlay={(picked) => {
                const index = videos.findIndex((held) => held.id === picked.id);
                playFromFolder(videos, index >= 0 ? index : 0);
              }}
              removeFromPlaylist={{
                label: getString("folder_remove_video"),
                onRemove: (picked) => {
                  void removeVideoFromFolder(folder.id, picked.id);
                },
              }}
            />
          ))}
        </div>
      )}

      {renaming && (
        <FolderFormDialog
          title={getString("folder_rename")}
          confirmLabel={getString("rename")}
          initialName={folder.name}
          onSubmit={async (name) => {
            await renameFolder(folder.id, name);
            setRenaming(false);
          }}
          onCancel={() => setRenaming(false)}
        />
      )}
    </div>
  );
}
