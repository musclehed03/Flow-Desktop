import { Pencil, Trash2 } from 'lucide-react';
import type { StoredFolder } from '../../lib/folderLibrary';
import { getString } from '../../lib/i18n/index';
import { MediaMenu, type MediaMenuAction } from '../ui/MediaMenu';
import type { MenuAnchor } from '../ui/AnchoredPortalMenu';

/** One folder's menu in the side rail: rename it, or delete it (its videos are not deleted). */
export function FolderRailMenu({
  folder,
  anchor,
  onClose,
  onRename,
  onDelete,
}: {
  folder: StoredFolder;
  anchor: MenuAnchor;
  onClose: () => void;
  onRename: (folder: StoredFolder) => void;
  onDelete: (folder: StoredFolder) => void;
}) {
  const actions: MediaMenuAction[] = [
    {
      id: 'rename',
      label: getString('rename'),
      icon: <Pencil size={16} />,
      group: 'library',
      onSelect: () => onRename(folder),
    },
    {
      id: 'delete',
      label: getString('delete'),
      icon: <Trash2 size={16} />,
      group: 'library',
      danger: true,
      onSelect: () => onDelete(folder),
    },
  ];

  return (
    <MediaMenu
      anchor={anchor}
      onClose={onClose}
      actions={actions}
      header={{ title: folder.name }}
    />
  );
}
