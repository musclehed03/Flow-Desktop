import { getString } from "../lib/i18n/index";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { AddAllToPlaylistDialog } from "../components/playlist/AddAllToPlaylistDialog";
import { PlaylistAmbientHeader } from "../components/playlist/PlaylistAmbientHeader";
import { PlaylistFormDialog } from "../components/playlist/PlaylistFormDialog";
import { addVideosToQueueWithToast, PlaylistSelectionActions } from "../components/playlist/PlaylistSelectionActions";
import { LoadMoreRow } from "../components/ui/LoadMoreRow";
import { PlaylistSortableList } from "../components/playlist/PlaylistSortableList";
import {
  availablePlaylistSortOrders,
  loadPlaylistSortOrder,
  resolvePlaylistSortOrder,
  savePlaylistSortOrder,
  sortPlaylistVideos,
  type PlaylistSortOrder,
} from "../lib/playlistSort";
import {
  formatVideoCountText,
  getStoredPlaylistById,
  isProtectedPlaylistId,
  removePlaylistFromLibrary,
  removeVideosFromStoredPlaylist,
  restoreStoredPlaylistTracks,
  savePlaylistToLibrary,
  updateStoredPlaylistDetails,
  updateStoredPlaylistTracks,
  WATCH_LATER_PLAYLIST_ID,
} from "../lib/playlistLibrary";
import { sweepWatchedFromWatchLater } from "../lib/watchLaterCleanup";
import { videoToFileEntry } from "../lib/playlistFile";
import { filterVideosBySearch } from "../lib/playlistSearch";
import { savePlaylistWhenLoaded } from "../lib/playlistTransfer";
import { useDebounce } from "../lib/useDebounce";
import { useMultiSelect } from "../lib/useMultiSelect";
import { queueLaterPages } from "../lib/playlistQueue";
import { usePlaylistDetails } from "../lib/usePlaylistDetails";
import { usePublishTitle } from "../lib/usePublishTitle";
import { useCollectionDownloadState } from "../lib/useCollectionDownloads";
import { youtubePlaylistUrl } from "../lib/youtubeUrl";
import { copyText } from "../lib/clipboard";
import { useMixedMediaQueueStore } from "../lib/mixedMediaQueue";
import { showSaveFailedToast, showSaveToast, type SaveDestination, type SavedItem } from "../lib/saveToast";
import { confirmPlaylistRemoval } from "../lib/confirmPlaylistRemoval";
import { fisherYates } from "../lib/musicShuffle";
import { usePlayerStore } from "../store/usePlayerStore";
import { useDownloadStore } from "../store/useDownloadStore";
import { useUiStore } from "../store/useUiStore";
import type { PlaylistSummary, VideoSummary } from "../types/video";

interface PlaylistDetailsPageProps {
  playlistIdOverride?: string;
  onAddToQueue?: (video: VideoSummary) => void;
}

export function PlaylistDetailsPage({
  playlistIdOverride,
  onAddToQueue,
}: PlaylistDetailsPageProps) {
  const params = useParams<{ playlistId: string }>();
  const playlistId = playlistIdOverride ?? params.playlistId;
  const navigate = useNavigate();
  const setQueue = usePlayerStore((state) => state.setQueue);
  const startMixedQueue = useMixedMediaQueueStore((state) => state.start);
  const showToast = useUiStore((state) => state.showToast);

  const {
    loading,
    error,
    storedPlaylist,
    meta,
    videos,
    hasMore,
    loadingMore,
    loadMoreFailed,
    loadMore,
    loadAllVideos,
    setVideos,
    applyDetails,
    hidesUnavailable,
  } = usePlaylistDetails(playlistId);
  usePublishTitle(meta?.title);

  const [storedSortOrder, setStoredSortOrder] = useState<string | null>(() =>
    playlistId ? loadPlaylistSortOrder(playlistId) : null,
  );
  const [savedInLibrary, setSavedInLibrary] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [searchQuery, setSearchQuery] = useState("");
  const appliedSearch = useDebounce(searchQuery, 150);
  const [editing, setEditing] = useState(false);
  const [addingAll, setAddingAll] = useState(false);

  useEffect(() => {
    setStoredSortOrder(playlistId ? loadPlaylistSortOrder(playlistId) : null);
    setSearchQuery("");
  }, [playlistId]);

  useEffect(() => {
    setSavedInLibrary(Boolean(storedPlaylist));
  }, [storedPlaylist]);

  const handleSortChange = useCallback((next: PlaylistSortOrder) => {
    setStoredSortOrder(next);
    if (playlistId) savePlaylistSortOrder(playlistId, next);
  }, [playlistId]);

  const isProtected =
    Boolean(storedPlaylist?.isProtected) ||
    (playlistId ? isProtectedPlaylistId(playlistId) : false);
  const isOwned = storedPlaylist?.source === "Owned" && !isProtected;
  const isLocalPlaylist = savedInLibrary || isProtected;
  const sortOrder = resolvePlaylistSortOrder(storedSortOrder, isLocalPlaylist);

  // Sorting by date or popularity and searching are only right over the whole playlist.
  const needsWholePlaylist = sortOrder !== "manual" || appliedSearch.trim() !== "";
  useEffect(() => {
    if (needsWholePlaylist && hasMore) void loadAllVideos().catch(() => undefined);
  }, [needsWholePlaylist, hasMore, loadAllVideos]);

  const displayVideos = useMemo(
    () => sortPlaylistVideos(videos, sortOrder, isProtected),
    [videos, sortOrder, isProtected],
  );
  const shownVideos = useMemo(
    () => filterVideosBySearch(displayVideos, appliedSearch),
    [displayVideos, appliedSearch],
  );

  const shownIds = useMemo(() => shownVideos.map((video) => video.id), [shownVideos]);
  const selection = useMultiSelect(shownIds);
  const selectedVideos = useMemo(
    () => shownVideos.filter((video) => selection.selectedIds.has(video.id)),
    [shownVideos, selection.selectedIds],
  );

  const leadVideo = videos[0];
  const heroThumbnailUrl = leadVideo?.thumbnailUrl ?? meta?.thumbnailUrl ?? null;

  const openCollectionDownload = useDownloadStore((state) => state.openCollection);
  const downloadState = useCollectionDownloadState(meta?.id, "playlist");

  const handleDownloadPlaylist = async () => {
    if (!meta || videos.length === 0) return;
    openCollectionDownload({
      kind: "playlist",
      meta: {
        collectionId: meta.id,
        title: meta.title,
        author: meta.channelName || undefined,
        thumbnailUrl: heroThumbnailUrl ?? meta.thumbnailUrl ?? undefined,
      },
      load: () => (hasMore ? loadAllVideos().catch(() => videos) : Promise.resolve(videos)),
    });
  };

  // Watched elsewhere since this list was last open.
  const swept = useRef(false);
  useEffect(() => {
    if (playlistId !== WATCH_LATER_PLAYLIST_ID || loading || swept.current) return;
    swept.current = true;
    void sweepWatchedFromWatchLater(videos, handleTracksChanged);
    // Once per visit, over what the page first loaded.
  }, [playlistId, loading]);

  const handleExport = async () => {
    if (!meta) return;
    await savePlaylistWhenLoaded(async () => ({
      name: meta.title,
      description: isOwned ? meta.description ?? "" : "",
      isMusic: false,
      videos: (hasMore ? await loadAllVideos() : videos).map(videoToFileEntry),
    }));
  };

  const handleSaveDetails = async (name: string, description: string) => {
    if (!meta) return;
    try {
      const updated = await updateStoredPlaylistDetails(meta.id, name, description);
      if (!updated) throw new Error("Playlist not found");
      applyDetails(updated);
      setEditing(false);
    } catch (saveError) {
      console.error("Failed to edit playlist", saveError);
      showToast({ variant: "error", message: getString("playlist_edit_failed") });
    }
  };

  const handleTracksChanged = useCallback((tracks: VideoSummary[]) => {
    setVideos(tracks);
    if (storedPlaylist) {
      applyDetails({
        ...storedPlaylist,
        videoCount: tracks.length,
        videoCountText: formatVideoCountText(tracks.length),
      });
    }
  }, [storedPlaylist, setVideos, applyDetails]);

  const handleReorder = useCallback(async (nextVideos: VideoSummary[]) => {
    setVideos(nextVideos);
    if (storedPlaylist) {
      await updateStoredPlaylistTracks(storedPlaylist.id, nextVideos);
    }
  }, [storedPlaylist, setVideos]);

  const handleRemoveVideo = useCallback(async (video: VideoSummary, item: SavedItem) => {
    if (!meta) return;
    const id = meta.id;
    const destination: SaveDestination = id === WATCH_LATER_PLAYLIST_ID
      ? { kind: "watchLater" }
      : { kind: "playlist", id, name: meta.title };
    const reload = async () => {
      handleTracksChanged((await getStoredPlaylistById(id))?.tracks ?? []);
    };
    try {
      const removed = await removeVideosFromStoredPlaylist(id, new Set([video.id]));
      await reload();
      showSaveToast({
        destination,
        item,
        removed: true,
        undo: () => restoreStoredPlaylistTracks(id, removed).then(reload),
      });
    } catch (removeError) {
      console.error("Failed to remove a video from the playlist", removeError);
      showSaveFailedToast({ destination, item, removed: true, retry: () => handleRemoveVideo(video, item) });
    }
  }, [meta, handleTracksChanged]);

  const handleCopyLink = async () => {
    if (!meta) return;
    if (await copyText(youtubePlaylistUrl(meta.id))) {
      showToast({ variant: "success", message: getString('playlist_playlist_link_copied') });
    } else {
      showToast({ variant: "error", message: getString('playlist_could_not_copy_link') });
    }
  };

  const librarySummary = (): PlaylistSummary | null => meta && {
    type: "playlist",
    id: meta.id,
    title: meta.title,
    thumbnailUrl: heroThumbnailUrl ?? meta.thumbnailUrl ?? null,
    videoCountText: meta.videoCountText,
  };

  // Saving walks every remaining page of the playlist before it can store
  // the tracks — seconds of network on a long playlist. The click must paint
  // its pending state at once and ignore repeats, or a second click starts
  // the whole walk over while the first is still running.
  const handleSaveToLibrary = async () => {
    if (savingRef.current) return;
    const summary = librarySummary();
    if (!meta || !summary) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const playlists = await savePlaylistToLibrary(summary);
      const saved = playlists.find((playlist) => playlist.id === meta.id);
      if (saved) setVideos(saved.tracks);
      setSavedInLibrary(true);
      showToast({
        variant: "success",
        message: `Saved "${meta.title}" to library`,
      });
    } catch (saveError) {
      console.error("Failed to save playlist to library", saveError);
      showToast({ variant: "error", message: getString('playlist_could_not_save_playlist') });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleRemoveFromLibrary = async () => {
    const summary = librarySummary();
    if (!meta || !summary || isProtected) return;
    if (!await confirmPlaylistRemoval(summary, isOwned)) return;

    try {
      await removePlaylistFromLibrary(meta.id);
      setSavedInLibrary(false);
      showToast({
        variant: "success",
        message: isOwned
          ? `Deleted "${meta.title}"`
          : `Removed "${meta.title}" from library`,
      });
      navigate("/playlists");
    } catch (removeError) {
      console.error("Failed to remove playlist from library", removeError);
      showToast({ variant: "error", message: getString('playlist_could_not_update_library') });
    }
  };

  const editable = isProtected || isOwned;
  // Memoized like the handlers below: a fresh context object per render would hand every
  // callback a new dependency each time and defeat them all.
  const playlistContext = useMemo(
    () => (meta
      ? { id: meta.id, title: meta.title, editable, reorderable: editable && sortOrder === "manual" }
      : null),
    [meta, editable, sortOrder],
  );

  const queueRest = useCallback(() => {
    if (!playlistContext || !hasMore) return;
    void queueLaterPages(playlistContext, displayVideos, async () =>
      sortPlaylistVideos(await loadAllVideos(), sortOrder, isProtected),
    );
  }, [playlistContext, hasMore, displayVideos, loadAllVideos, sortOrder, isProtected]);

  const playQueue = useCallback((shuffle: boolean) => {
    if (displayVideos.length === 0) return;
    const queue = shuffle
      ? fisherYates(displayVideos)
      : displayVideos;
    const first = queue[0];
    if (!first) return;
    if (queue.some((item) => item.mediaKind === "music")) {
      startMixedQueue(queue, 0);
      return;
    }
    setQueue(queue, 0, playlistContext, shuffle ? displayVideos : null);
    queueRest();
    navigate(`/watch/${first.id}`);
  }, [displayVideos, playlistContext, startMixedQueue, setQueue, navigate, queueRest]);

  // Stable identities, same reason as App.tsx's handlers: this ends up as the onPlay prop of
  // every row, so a fresh closure per render defeats React.memo(VideoCard) for all 375 rows.
  const playFromPlaylist = useCallback((video: VideoSummary) => {
    const startIndex = displayVideos.findIndex((item) => item.id === video.id);
    const safeIndex = startIndex >= 0 ? startIndex : 0;
    if (displayVideos.some((item) => item.mediaKind === "music")) {
      startMixedQueue(displayVideos, safeIndex);
      return;
    }
    setQueue(displayVideos, safeIndex, playlistContext);
    queueRest();
    navigate(`/watch/${video.id}`);
  }, [displayVideos, playlistContext, startMixedQueue, setQueue, navigate, queueRest]);

  // One object, not a fresh literal in JSX per render: it is a prop of every row.
  const removeFromPlaylist = useMemo(
    () => (editable && meta
      ? {
          label: getString(meta.id === WATCH_LATER_PLAYLIST_ID ? "video_remove_from_watch_later" : "queue_remove_from_playlist"),
          onRemove: (video: VideoSummary, item: SavedItem) => void handleRemoveVideo(video, item),
        }
      : undefined),
    [editable, meta, handleRemoveVideo],
  );

  if (loading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4">
        <Loader2 className="animate-spin text-[var(--color-primary)]" size={36} />
        <p className="text-sm font-medium text-chrome-neutral-500">{getString('playlist_loading_playlist')}</p>
      </div>
    );
  }

  if (error || !meta) {
    return (
      <div className="mx-auto flex h-full max-w-3xl flex-col items-center justify-center px-6 text-center">
        <p className="text-sm text-chrome-neutral-400">{error ?? "Playlist not found."}</p>
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="mt-4 text-sm font-medium text-[var(--color-primary)] transition-colors hover:opacity-90"
        >
          Go back
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mx-auto grid h-full min-h-0 w-full max-w-[1600px] grid-cols-1 gap-8 p-6 lg:grid-cols-[360px_1fr]">
          <PlaylistAmbientHeader
            meta={meta}
            heroVideoId={leadVideo?.id}
            heroThumbnailUrl={heroThumbnailUrl}
          canPlay={displayVideos.length > 0}
          onPlayAll={() => playQueue(false)}
          onShuffle={() => playQueue(true)}
          onDownload={() => void handleDownloadPlaylist()}
          downloadActive={downloadState.active}
          downloadComplete={downloadState.isComplete}
          onAddToQueue={() => addVideosToQueueWithToast(displayVideos)}
          onCopyLink={handleCopyLink}
          onSaveToLibrary={handleSaveToLibrary}
          onRemoveFromLibrary={handleRemoveFromLibrary}
          onEdit={() => setEditing(true)}
          onAddAll={() => setAddingAll(true)}
          onExport={() => void handleExport()}
          hidesUnavailable={hidesUnavailable}
          isSaved={savedInLibrary}
          saving={saving}
          isProtected={isProtected}
          isOwned={isOwned}
        />

        <PlaylistSortableList
          videos={videos}
          displayVideos={shownVideos}
          sortOrder={sortOrder}
          sortOptions={availablePlaylistSortOrders(isLocalPlaylist)}
          onSortChange={handleSortChange}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onReorder={handleReorder}
          onPlay={playFromPlaylist}
          onAddToQueue={onAddToQueue}
          removeFromPlaylist={removeFromPlaylist}
          selecting={selection.selecting}
          selectedIds={selection.selectedIds}
          onToggleSelected={selection.toggle}
          onStartSelecting={selection.start}
          selectionBar={
            <PlaylistSelectionActions
              playlistId={meta.id}
              editable={editable}
              selected={selectedVideos}
              allSelected={selection.allSelected}
              onToggleAll={() => selection.toggleAll(shownIds)}
              onDone={selection.stop}
              onTracksChanged={handleTracksChanged}
            />
          }
          footer={
            <LoadMoreRow
              hasMore={hasMore}
              loading={loadingMore}
              failed={loadMoreFailed}
              onLoadMore={() => void loadMore()}
              loadingText={getString("playlist_loading_more")}
              failedText={getString("playlist_load_more_failed")}
            />
          }
        />
      </div>

      {editing && (
        <PlaylistFormDialog
          title={getString("playlist_edit")}
          confirmLabel={getString("save")}
          initialName={meta.title}
          initialDescription={meta.description ?? ""}
          onSubmit={handleSaveDetails}
          onCancel={() => setEditing(false)}
        />
      )}
      {addingAll && (
        <AddAllToPlaylistDialog
          excludePlaylistId={meta.id}
          loadVideos={() => (hasMore ? loadAllVideos() : Promise.resolve(videos))}
          onClose={() => setAddingAll(false)}
        />
      )}
    </div>
  );
}

export default PlaylistDetailsPage;
