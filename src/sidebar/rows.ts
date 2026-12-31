import * as vscode from 'vscode';
import { icons, validIcon } from '../folders/icons';
import { folderId, indexFolders, same, title, uncategorized, type Folder, type InstalledExtension, type Inventory, type Snapshot } from '../folders/library';
import { selectedIds } from '../folders/selection';
import { automaticIcon, extensionTags } from '../folders/tags';
import type { SidebarRow } from './messages';

export const assetIcon = (context: vscode.ExtensionContext, file: string) =>
  vscode.Uri.joinPath(context.extensionUri, 'webview', 'assets', file + '.svg');

function extensionIcon({ icon }: InstalledExtension) {
  if (icon) return vscode.Uri.joinPath(vscode.Uri.parse(icon.root), icon.path);
}

export function folderIcon(context: vscode.ExtensionContext, folder: Folder, installed: Inventory, active = false) {
  if (validIcon(folder.icon) && folder.icon.startsWith('data:')) return vscode.Uri.parse(folder.icon);
  const builtin = icons.get(folder.icon ?? '') ?? icons.get(automaticIcon(folder, installed) ?? '');
  if (builtin) return assetIcon(context, builtin.file);
  const tag = folder.name.toLowerCase();
  for (const id of folder.extensions) {
    const ext = installed.get(id);
    if (!ext || !(id.endsWith('.' + tag) || extensionTags(ext).includes(tag))) continue;
    const image = extensionIcon(ext);
    if (image) return image;
  }
  return new vscode.ThemeIcon(active ? 'folder-opened' : 'folder');
}

export function rows(context: vscode.ExtensionContext, { library, order, names, installed, paused, stale }: Snapshot, webview: vscode.Webview) {
  const maxTooltipTags = 8;
  const result: SidebarRow[] = [];
  function icon(value: vscode.ThemeIcon | vscode.Uri) {
    if (value instanceof vscode.ThemeIcon) return value.id;
    return value.scheme === 'data' ? value.toString(true) : webview.asWebviewUri(value).toString();
  }
  function group(item: SidebarRow, ids: string[]) {
    const { id, contextValue } = item;
    result.push(item);
    for (const extensionId of ids) {
      const ext = installed.get(extensionId)!;
      const tags = extensionTags(ext);
      const image = extensionIcon(ext);
      const status = paused.includes(extensionId) ? 'Paused' : 'Enabled';
      // A shared extension needs a distinct row ID in each folder so dragging removes the right copy.
      result.push({
        id: 'extension:' + id + ':' + extensionId, parent: id, extensionId, tags,
        label: title(extensionId, installed), description: status, icon: image ? icon(image) : 'extensions',
        tooltip: [extensionId, status + ' in this window', tags.slice(0, maxTooltipTags).join(' · ')].filter(Boolean).join('\n'),
        contextValue: contextValue === 'folder' ? 'member' : 'unfiled'
      });
    }
  }
  const index = indexFolders(library.folders, order);
  for (const folder of index.tree()) {
    const { name, parent, extensions } = folder;
    const active = names.includes(name);
    const children = index.children.get(name)?.map(f => f.name) ?? [];
    const tools = [...children, ...extensions.map(id => title(id, installed))];
    group({
      id: folderId(folder), parent: parent && folderId(index.byName.get(parent)!), label: name, contextValue: 'folder',
      checked: active, container: index.isContainer(folder),
      icon: icon(folderIcon(context, folder, installed)), description: active && stale ? 'Reapply' : String(index.members(folder).length),
      tooltip: `Expand or collapse ${name}\n${tools.join(', ') || 'Empty folder'}`
    }, extensions);
  }
  for (const preset of library.presets) {
    const label = preset.folders.join(' + ');
    result.push({
      id: 'preset:' + preset.name, label: preset.name, contextValue: 'preset', icon: 'layers',
      description: same(names, preset.folders) && !stale ? '✓ Active' : label,
      tooltip: 'Switch to ' + label, folderIds: selectedIds(library, preset.folders)
    });
  }
  // Uncategorized is computed on every refresh. It has no saved folder to keep in sync.
  const rest = uncategorized(library, installed)
    .sort((a, b) => title(a, installed).localeCompare(title(b, installed)));
  group({
    id: 'unassigned:Uncategorized', label: 'Uncategorized', contextValue: 'unassigned',
    icon: 'extensions', description: String(rest.length), tooltip: 'Right-click for folder suggestions or drag an extension into a folder.'
  }, rest);
  return result;
}
