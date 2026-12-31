import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { FolderOpen, ImagePlus } from "lucide-react";
import { Button } from "../ui/Button";
import { ProfileAvatar } from "../ui/ProfileAvatar";
import { SegmentedControl } from "../ui/SegmentedControl";
import {
  browseProfilePhotos,
  previewProfilePhotoPath,
  previewProfilePhotoStored,
  profilePhotoThumbnail,
  type PhotoBrowseEntry,
  type PhotoFrame,
} from "../../lib/api/profiles";
import { normalizeBackendError } from "../../lib/api/errors";
import { pickFile, pickFolder } from "../../lib/dialogs";
import { getString } from "../../lib/i18n/index";
import { clampPhotoFrame } from "../../lib/profiles/avatarFrame";

/**
 * The profile-picture picker. The native file dialog shows no thumbnails
 * (a GTK chooser quirk no setting reaches), so the pictures are browsed
 * in-app: a grid of real thumbnails from the Pictures folder (or any
 * folder she points it at), then framing controls — fit or fill, zoom,
 * position — with a live preview rendered by the same backend code that
 * saves the avatar, so the framed result she sees is the one she gets.
 * Thumbnails decode lazily as cells scroll into view and the grid pages
 * in chunks, so a large folder never loads full-size originals.
 */

const PAGE_SIZE = 48;
const thumbCache = new Map<string, string>();

function ThumbCell({
  entry,
  selected,
  onPick,
}: {
  entry: PhotoBrowseEntry;
  selected: boolean;
  onPick: (path: string) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState<string | null>(() => thumbCache.get(entry.path) ?? null);

  useEffect(() => {
    if (src) return;
    const node = ref.current;
    if (!node) return;
    let live = true;
    const load = () => {
      void profilePhotoThumbnail(entry.path)
        .then((url) => {
          thumbCache.set(entry.path, url);
          if (live) setSrc(url);
        })
        .catch(() => undefined);
    };
    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => {
        live = false;
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((item) => item.isIntersecting)) {
          load();
          observer.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [entry.path, src]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={() => onPick(entry.path)}
      aria-label={entry.name}
      aria-pressed={selected}
      title={entry.name}
      className={`aspect-square w-full overflow-hidden rounded-lg border bg-surface-container-low ${
        selected ? "border-[var(--color-primary)] ring-2 ring-[var(--color-primary)]" : "border-outline-soft"
      }`}
    >
      {src ? (
        <img src={src} alt="" className="h-full w-full object-cover" draggable={false} loading="lazy" />
      ) : (
        <span className="block h-full w-full animate-pulse bg-surface-container-high" aria-hidden="true" />
      )}
    </button>
  );
}

export interface AvatarPhotoPickerProps {
  /** The profile being edited; absent while creating one. */
  profileId?: string;
  /** Colour for the preview avatar's letterbox background. */
  colorKey: string;
  /** The saved photo's data URL, when the profile already has one. */
  existingPhoto?: string;
  /** A picture picked in this session (grid, folder files, or dialog). */
  photoPath: string | null;
  onPick: (path: string) => void;
  frame: PhotoFrame;
  onFrameChange: (frame: PhotoFrame) => void;
}

export function AvatarPhotoPicker({
  profileId,
  colorKey,
  existingPhoto,
  photoPath,
  onPick,
  frame,
  onFrameChange,
}: AvatarPhotoPickerProps) {
  const [folder, setFolder] = useState<string | null>(null);
  const [entries, setEntries] = useState<PhotoBrowseEntry[]>([]);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [browseFailed, setBrowseFailed] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [noSource, setNoSource] = useState(false);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; frame: PhotoFrame } | null>(null);

  const loadFolder = (next?: string) => {
    void browseProfilePhotos(next)
      .then((browse) => {
        setFolder(browse.folder);
        setEntries(browse.entries);
        setVisibleCount(PAGE_SIZE);
        setBrowseFailed(false);
      })
      .catch(() => setBrowseFailed(true));
  };

  useEffect(() => {
    loadFolder();
    // The default folder is resolved once per picker session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live preview: debounce slider/drag changes; the render is the backend's
  // own, so the preview cannot drift from the saved result.
  useEffect(() => {
    if (!photoPath && !existingPhoto) {
      setPreviewUrl(null);
      return;
    }
    let live = true;
    const timer = window.setTimeout(() => {
      const request = photoPath
        ? previewProfilePhotoPath(photoPath, frame)
        : previewProfilePhotoStored(profileId ?? "", frame);
      void request
        .then((url) => {
          if (live) {
            setPreviewUrl(url);
            setNoSource(false);
          }
        })
        .catch((error: unknown) => {
          if (!live) return;
          const { kind, message } = normalizeBackendError(error);
          if (!photoPath && kind === "profilePhotoInvalid" && message === "noSource") {
            // A photo saved before framing existed: show it unframed and
            // say plainly that re-picking is how framing unlocks.
            setNoSource(true);
            setPreviewUrl(existingPhoto ?? null);
          }
        });
    }, 150);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [frame, photoPath, profileId, existingPhoto]);

  const chooseFolder = async () => {
    const picked = await pickFolder(getString("profiles_photo_dialog_title"));
    if (picked) loadFolder(picked);
  };

  const chooseFile = async () => {
    const path = await pickFile(getString("profiles_photo_dialog_title"), [
      { name: getString("profiles_photo_filter"), extensions: ["png", "jpg", "jpeg", "webp"] },
    ]);
    if (path) onPick(path);
  };

  const setFrame = (patch: Partial<PhotoFrame>) => onFrameChange(clampPhotoFrame({ ...frame, ...patch }));

  const onPreviewPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, frame };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPreviewPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const size = event.currentTarget.clientWidth || 64;
    // Grab-and-pan: the picture follows the pointer, so the focal point
    // moves the other way.
    setFrame({
      x: drag.frame.x - (event.clientX - drag.startX) / size,
      y: drag.frame.y - (event.clientY - drag.startY) / size,
    });
  };
  const endDrag = () => {
    dragRef.current = null;
  };

  const showFraming = Boolean(photoPath || existingPhoto);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-xs text-chrome-neutral-400">
          {folder ? getString("profiles_photo_folder", folder) : ""}
        </span>
        <Button variant="ghost" onClick={() => void chooseFolder()}>
          <FolderOpen className="h-4 w-4" />
          {getString("profiles_photo_change_folder")}
        </Button>
        <Button variant="ghost" onClick={() => void chooseFile()}>
          <ImagePlus className="h-4 w-4" />
          {getString("profiles_photo_browse_files")}
        </Button>
      </div>

      {entries.length > 0 ? (
        <>
          <div className="grid max-h-56 grid-cols-4 gap-2 overflow-y-auto pe-1" role="listbox" aria-label={getString("profiles_avatar_photo")}>
            {entries.slice(0, visibleCount).map((entry) => (
              <ThumbCell key={entry.path} entry={entry} selected={photoPath === entry.path} onPick={onPick} />
            ))}
          </div>
          {visibleCount < entries.length && (
            <Button variant="tonal" onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
              {getString("profiles_photo_more")}
            </Button>
          )}
        </>
      ) : (
        <p className="text-xs text-chrome-neutral-400">
          {browseFailed ? getString("profiles_photo_none") : getString("profiles_photo_loading")}
        </p>
      )}

      {showFraming && (
        <div className="flex flex-col gap-3 rounded-lg border border-outline-soft bg-surface-container-low p-3">
          <div className="flex items-center gap-4">
            <div
              role="img"
              aria-label={getString("profiles_photo_preview")}
              className="shrink-0 cursor-grab touch-none active:cursor-grabbing"
              onPointerDown={onPreviewPointerDown}
              onPointerMove={onPreviewPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <ProfileAvatar name="" colorKey={colorKey} kind="photo" photoSrc={previewUrl ?? existingPhoto} size="xl" />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="text-sm text-chrome-neutral-400">{getString("profiles_photo_fit")}</span>
              <SegmentedControl<"fill" | "fit">
                value={frame.fit}
                onChange={(fit) => setFrame({ fit })}
                label={getString("profiles_photo_fit")}
                options={[
                  { value: "fill", label: getString("profiles_photo_fill") },
                  { value: "fit", label: getString("profiles_photo_whole") },
                ]}
              />
              <p className="text-xs text-chrome-neutral-400">{getString("profiles_photo_drag_hint")}</p>
            </div>
          </div>

          <label className="flex items-center gap-3 text-sm text-chrome-neutral-400">
            <span className="w-28 shrink-0">{getString("profiles_photo_zoom")}</span>
            <input
              type="range"
              min={0.2}
              max={3}
              step={0.05}
              value={frame.zoom}
              aria-label={getString("profiles_photo_zoom")}
              onChange={(event) => setFrame({ zoom: Number(event.target.value) })}
              className="flex-1"
            />
            <span className="w-12 text-end font-mono text-xs">{Math.round(frame.zoom * 100)}%</span>
          </label>
          <label className="flex items-center gap-3 text-sm text-chrome-neutral-400">
            <span className="w-28 shrink-0">{getString("profiles_photo_move_x")}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={frame.x}
              aria-label={getString("profiles_photo_move_x")}
              onChange={(event) => setFrame({ x: Number(event.target.value) })}
              className="flex-1"
            />
          </label>
          <label className="flex items-center gap-3 text-sm text-chrome-neutral-400">
            <span className="w-28 shrink-0">{getString("profiles_photo_move_y")}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={frame.y}
              aria-label={getString("profiles_photo_move_y")}
              onChange={(event) => setFrame({ y: Number(event.target.value) })}
              className="flex-1"
            />
          </label>

          {noSource && <p className="text-xs text-chrome-neutral-400">{getString("profiles_photo_reframe_hint")}</p>}
        </div>
      )}
    </div>
  );
}
