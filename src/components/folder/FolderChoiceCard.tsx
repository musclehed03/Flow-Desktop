import { Bookmark, Folder } from "lucide-react";
import { getPlural } from "../../lib/i18n/index";
import type { StoredFolder } from "../../lib/folderLibrary";

/** A row naming a folder something can be filed into: folder icon and name, never color alone. */
export function FolderChoiceCard({
  folder,
  saved,
  busy = false,
  onClick,
}: {
  folder: StoredFolder;
  /** Makes the row a toggle with a bookmark that is filled while the folder holds the item. */
  saved?: boolean;
  busy?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={saved}
      aria-busy={busy || undefined}
      className="flex w-full items-center gap-3 rounded-lg p-2 text-start transition-colors hover:bg-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-surface-container-high text-chrome-neutral-300">
        <Folder size={20} />
      </span>

      <span className="min-w-0 flex-1">
        <span dir="auto" className="line-clamp-1 text-sm font-medium text-chrome-neutral-100">
          {folder.name}
        </span>
        <span className="line-clamp-1 text-xs text-chrome-neutral-500">
          {getPlural("folder_video_count", folder.videos.length)}
        </span>
      </span>

      {saved !== undefined && (
        <Bookmark
          aria-hidden
          size={20}
          className={`shrink-0 transition-colors duration-200 ease-out ${
            saved ? "fill-current text-primary" : "text-chrome-neutral-400"
          }`}
        />
      )}
    </button>
  );
}
