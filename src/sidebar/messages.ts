import type { FolderGroup } from '../folders/tags';
import type { ProfileInfo, SyncAction } from '../profiles/registry';
import type { SettingsAction } from '../profiles/settings';

export type { ProfilePreview } from '../profiles/preview';

export const iconSize = 48;

export type SidebarRow = {
  id: string;
  label: string;
  icon: string;
  tooltip: string;
  description?: string;
  parent?: string;
} & (
  | { contextValue: 'folder'; checked: boolean; container?: boolean }
  | { contextValue: 'unassigned' }
  | { contextValue: 'preset'; folderIds: string[] }
  | { contextValue: 'member' | 'unfiled'; parent: string; extensionId: string; tags?: string[] }
);

// React sends actions to the extension host. SidebarUpdate carries the resulting rows back.
export type SidebarMessage =
  | { type: 'ready' }
  | FolderMessage
  | { type: 'profiles'; settings?: boolean }
  | { type: 'profilePreview'; id: string }
  | { type: 'sync'; action: SyncAction }
  | ({ type: 'settings' } & SettingsAction)
  | { type: 'manageProfiles' }
  | { type: 'createProfile' }
  | { type: 'duplicateProfile' }
  | { type: 'shareProfile' }
  | { type: 'switchProfile'; id?: string };

export type FolderMessage =
  | { type: 'finishProfileSwitch' }
  | { type: 'create' }
  | { type: 'organize'; uncategorized?: boolean }
  | { type: 'group'; token: string; names?: string[] }
  | { type: 'apply'; ids: string[] }
  | { type: 'deleteFolders'; ids: string[] }
  | { type: 'open' | 'add'; id: string }
  | { type: 'setIcon'; id: string; icon?: string; previous?: string }
  | { type: 'moveFolders'; id?: string; sources: string[] }
  | { type: 'move'; id: string; sources: string[] };

export type SidebarUpdate = { rows: SidebarRow[]; stale: boolean; resetSelection: boolean; expand?: string };
export type ProfilesUpdate = ProfileInfo & { type: 'profiles' };
export type GroupChoices = { type: 'group'; token: string; groups: FolderGroup[] };
export type GroupClosed = { type: 'groupClosed'; token: string };
export type IconChoices = {
  type: 'icons'; id: string; label: string; current?: string; automatic?: string;
  icons: { name: string; src: string; aliases: string[] }[];
};
