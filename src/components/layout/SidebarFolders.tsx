import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Folder, FolderOpen, Plus } from 'lucide-react';
import {
  FOLDER_LIBRARY_UPDATED_EVENT,
  createFolder,
  deleteFolder,
  loadFolders,
  renameFolder,
  type StoredFolder,
} from '../../lib/folderLibrary';
import { confirmAction } from '../../lib/dialogs';
import { growFromPoint } from '../../lib/direction';
import { getString } from '../../lib/i18n/index';
import { openInNewTab } from '../../lib/openTarget';
import { SidebarItem } from '../ui/SidebarItem';
import type { MenuAnchor } from '../ui/AnchoredPortalMenu';
import { FolderFormDialog } from '../folder/FolderFormDialog';
import { FolderRailMenu } from './FolderRailMenu';

/**
 * Your folders in the side rail, under their own first-class entry: every folder by name,
 * a New folder row, and rename/delete on a folder's right-click menu. Shown even when
 * there are none yet, so the feature can be found before it is used.
 */
export function SidebarFolders({ closeOverlay }: { closeOverlay?: () => void }) {
  const [folders, setFolders] = useState<StoredFolder[]>([]);
  const [menu, setMenu] = useState<{ folder: StoredFolder; anchor: MenuAnchor } | null>(null);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<StoredFolder | null>(null);
  const navigate = useNavigate();
  const location = useLocation();

  const load = useCallback(() => {
    void loadFolders()
      .then(setFolders)
      .catch((error) => console.warn('Failed to load folders for the rail', error));
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(FOLDER_LIBRARY_UPDATED_EVENT, load);
    return () => window.removeEventListener(FOLDER_LIBRARY_UPDATED_EVENT, load);
  }, [load]);

  const handleDelete = useCallback((folder: StoredFolder) => {
    void (async () => {
      const confirmed = await confirmAction({
        title: getString('folder_delete_title'),
        message: getString('folder_delete_body'),
        confirmLabel: getString('delete'),
        destructive: true,
      });
      if (!confirmed) return;
      await deleteFolder(folder.id);
      // Standing inside a folder that just went away leaves nowhere sensible; step out.
      if (location.pathname === `/folder/${folder.id}`) navigate('/folders');
    })();
  }, [location.pathname, navigate]);

  return (
    <>
      <SidebarItem
        onOpenInNewTab={openInNewTab}
        to="/folders"
        icon={<Folder className="h-6 w-6 shrink-0" />}
        activeIcon={<FolderOpen className="h-6 w-6 shrink-0" />}
        label={getString('library_folders_label')}
        onClick={closeOverlay}
      />
      {folders.map((folder) => (
        <SidebarItem
          key={folder.id}
          onOpenInNewTab={openInNewTab}
          to={`/folder/${folder.id}`}
          icon={<Folder className="h-5 w-5 shrink-0" />}
          label={folder.name}
          onClick={closeOverlay}
          onContextMenu={(point) => setMenu({ folder, anchor: { top: point.y, ...growFromPoint(point.x) } })}
        />
      ))}
      <SidebarItem
        icon={<Plus className="h-5 w-5 shrink-0" />}
        label={getString('folder_new')}
        onClick={() => setCreating(true)}
      />
      {menu && (
        <FolderRailMenu
          folder={menu.folder}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
          onRename={(folder) => {
            setMenu(null);
            setRenaming(folder);
          }}
          onDelete={(folder) => {
            setMenu(null);
            handleDelete(folder);
          }}
        />
      )}
      {creating && (
        <FolderFormDialog
          title={getString('folder_new')}
          confirmLabel={getString('folder_create')}
          onSubmit={async (name) => {
            await createFolder(name);
            setCreating(false);
          }}
          onCancel={() => setCreating(false)}
        />
      )}
      {renaming && (
        <FolderFormDialog
          title={getString('folder_rename')}
          confirmLabel={getString('rename')}
          initialName={renaming.name}
          onSubmit={async (name) => {
            await renameFolder(renaming.id, name);
            setRenaming(null);
          }}
          onCancel={() => setRenaming(null)}
        />
      )}
    </>
  );
}
