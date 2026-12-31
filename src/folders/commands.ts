import * as vscode from 'vscode';
import { isDeepStrictEqual } from 'node:util';
import { askName, chooseFolders, confirm, folderChoices, info, withSource } from '../sidebar/pickers';
import type { SidebarRow } from '../sidebar/messages';
import { validIcon } from './icons';
import {
  deleteFolders, exportFolder, extensionIds, folderById, folderId, mergeLibrary, moveFolders, rename,
  same, title, type Folder, type Library
} from './library';
import { selectedIds, selectedNames } from './selection';
import type { FolderStore } from './storage';
import { extensionTags } from './tags';

const { window, workspace } = vscode;
type MenuItem = Pick<SidebarRow, 'label' | 'contextValue'> & { folderId?: string };
type Member = { extensionId: string; folderId?: string };
export type Register = <T = MenuItem>(name: string, action: (item: T) => unknown) => void;

// Old command callers supplied a label. Never fall back to it when the original ID has disappeared.
export function menuFolder(library: Library, item: MenuItem) {
  return folderById(library, item.folderId ?? selectedIds(library, [item.label])[0]);
}

function extensionActions(store: FolderStore, self: string) {
  const { inventory, readSavedLibrary, save } = store;
  // A drag supplies the source ID. The + button omits it so one tool can be shared.
  function move(items: Member[], destination?: string, before?: Library) {
    const { installed } = inventory();
    const saved = before ?? readSavedLibrary(installed);
    const library = structuredClone(saved);
    const target = destination === undefined ? undefined : folderById(library, destination);
    for (const { folderId: sourceId, extensionId } of items) {
      if (sourceId === destination) continue;
      const [id] = extensionIds([extensionId], self);
      if (target && !installed.has(id)) throw new Error('Install or enable ' + id + ' in VS Code first.');
      if (target && !target.extensions.includes(id)) target.extensions.push(id);
      if (sourceId !== undefined) {
        const source = folderById(library, sourceId);
        if (!source.extensions.includes(id)) throw new Error('This extension moved. Review the folder and try again.');
        source.extensions = source.extensions.filter(other => other !== id);
      }
    }
    // Saving a starter layout opts it into Settings Sync.
    if (isDeepStrictEqual(library.folders, saved.folders)) return store.checkLibrary(saved);
    return save(saved, library, target?.name ?? 'Uncategorized');
  }

  function remove(item: Member & { folder?: string }) {
    const source = item.folderId ?? (item.folder && selectedIds(readSavedLibrary(), [item.folder])[0]);
    if (source) return move([{ extensionId: item.extensionId, folderId: source }]);
  }

  async function add(target: string, byId = false) {
    const saved = readSavedLibrary();
    const { name, extensions: existing } = folderById(saved, target);
    let ids: string[];
    if (byId) {
      const value = await window.showInputBox({
        title: withSource('Add extension IDs to ' + name),
        prompt: 'Enter installed, enabled extension IDs separated by spaces or commas', placeHolder: 'publisher.name'
      });
      if (!value?.trim()) return;
      ids = extensionIds(value.trim().split(/[\s,]+/), self);
    } else {
      const { installed } = inventory();
      const choices = [...installed.keys()].filter(id => !existing.includes(id))
        .map(id => ({ label: title(id, installed), description: id, detail: extensionTags(installed.get(id)!).join(' · '), id }))
        .sort((a, b) => a.label.localeCompare(b.label));
      if (!choices.length) return info('No more enabled extensions to add to ' + name + '.');
      const selected = await window.showQuickPick(choices, {
        canPickMany: true, matchOnDescription: true, matchOnDetail: true, title: withSource('Add extensions to ' + name),
        placeHolder: 'Search by name, extension ID or tag'
      });
      if (!selected?.length) return;
      ids = selected.map(entry => entry.id);
    }
    await move(ids.map(extensionId => ({ extensionId })), target, saved);
  }

  return { move, remove, add };
}

export function registerFolders(store: FolderStore, register: Register, self: string) {
  const { snapshot, readSavedLibrary, save } = store;
  const { add, move, remove } = extensionActions(store, self);
  registerDelete(store, register);
  registerBackups(store, register, self);
  register('remove', remove);

  function reparent(ids: string[], parentId?: string) {
    const saved = readSavedLibrary();
    const library = structuredClone(saved);
    const parent = parentId === undefined ? undefined : folderById(saved, parentId).name;
    moveFolders(library.folders, ids.map(id => folderById(saved, id).name), parent);
    if (library.folders.every((folder, i) => folder.parent === saved.folders[i].parent)) return;
    return save(saved, library, parent);
  }

  function setIcon(id: string, icon?: string, previous?: string) {
    if (icon !== undefined && !validIcon(icon)) throw new Error('Invalid folder icon.');
    const saved = readSavedLibrary();
    const library = structuredClone(saved);
    const folder = folderById(library, id);
    if (folder.icon === icon) return;
    if (folder.icon !== previous) throw new Error('This icon changed in another window. Choose the icon again.');
    if (icon) folder.icon = icon;
    else delete folder.icon;
    return save(saved, library);
  }

  function registerFolder(name: string, action: (id: string) => unknown) {
    register(name, async item => {
      if (item?.folderId !== undefined) return action(item.folderId);
      if (item?.label) return action(folderId(menuFolder(readSavedLibrary(), item)));
      const picked = await window.showQuickPick(folderChoices(snapshot()), { title: withSource('Choose a folder') });
      if (picked) return action(picked.id);
    });
  }

  registerFolder('add', add);
  registerFolder('addId', id => add(id, true));

  async function createFolder(parentId?: string) {
    const saved = readSavedLibrary();
    const library = structuredClone(saved);
    const parent = parentId === undefined ? undefined : folderById(library, parentId).name;
    const prompt = parent ? 'New subfolder in ' + parent : 'New folder';
    const name = (await askName(library, undefined, prompt))?.trim();
    if (!name) return;
    const folder: Folder = { name, parent, extensions: [] };
    library.folders.push(folder);
    await save(saved, library, parent);
    await add(folderId(folder));
  }
  register('create', () => createFolder());
  registerFolder('createSubfolder', createFolder);

  register('preset', async () => {
    const state = snapshot();
    const ids = await chooseFolders(state, 'Save a preset');
    if (!ids?.length) return;
    const folders = selectedNames(state.saved, ids);
    if (folders.length === 1) return info('Select at least two folders to save a combination.');
    const library = structuredClone(state.saved);
    if (state.library.presets.some(p => same(p.folders, folders))) return info('This combination is already saved.');
    const name = (await askName(library, undefined, 'Name this preset'))?.trim();
    if (name) {
      library.presets.push({ name, folders });
      await save(state.saved, library);
    }
  });
  register('rename', async item => {
    const saved = readSavedLibrary();
    const library = structuredClone(saved);
    const entry = item.contextValue === 'folder' ? menuFolder(library, item)
      : library.presets.find(p => p.name === item.label);
    if (!entry) return;
    const name = (await askName(library, entry, 'Rename ' + entry.name))?.trim();
    if (!name || name === entry.name) return;
    rename(library, entry, name);
    await save(saved, library, 'extensions' in entry ? name : undefined);
  });
  return { registerFolder, move, reparent, setIcon };
}

function registerDelete({ readSavedLibrary, snapshot, save }: FolderStore, register: Register) {
  async function confirmDeleteFolders(saved: Library, names: string[]) {
    const library = structuredClone(saved);
    deleteFolders(library, new Set(names));
    const lost = saved.presets.length - library.presets.length;
    const message = names.length === 1 ? `Delete “${names[0]}”?` : `Delete ${names.length} folders?`;
    const detail = [
      names.length > 1 ? names.join(' · ') : '',
      'Extensions stay installed. Unselected subfolders move to the nearest remaining parent or the top level.',
      'Presets will drop the deleted folders.' + (lost ? ` This will remove ${lost} empty ${lost === 1 ? 'preset' : 'presets'}.` : '')
    ].filter(Boolean).join('\n\n');
    if (await confirm(message, detail, 'Delete')) await save(saved, library);
  }
  register('delete', async item => {
    const saved = readSavedLibrary();
    if (item.contextValue === 'folder') {
      return confirmDeleteFolders(saved, [menuFolder(saved, item).name]);
    }
    if (item.contextValue !== 'preset' || !saved.presets.some(p => p.name === item.label)) return;
    if (await confirm(`Delete “${item.label}”?`, 'Your folders and installed extensions will stay unchanged.', 'Delete')) {
      await save(saved, { ...saved, presets: saved.presets.filter(p => p.name !== item.label) });
    }
  });
  register('deleteFolders', async (item?: { folderIds?: string[] }) => {
    const state = snapshot();
    const { saved } = state;
    let ids = item?.folderIds;
    if (ids === undefined) {
      const choices = folderChoices(state);
      if (!choices.length) return info('There are no folders to delete.');
      const picked = await window.showQuickPick(choices, {
        title: withSource('Delete folders'), canPickMany: true, placeHolder: 'Select folders, then choose OK to review'
      });
      ids = picked?.map(f => f.id);
    }
    if (!Array.isArray(ids) || !ids.length) return;
    const names = selectedNames(saved, ids);
    if (names.length !== ids.length) return info('The folder list changed. Select the folders again.');
    await confirmDeleteFolders(saved, names);
  });
}

function registerBackups({ readSavedLibrary, save }: FolderStore, register: Register, self: string) {
  const filters = { 'Extension Folders': ['json'] };
  const maxBytes = 1_048_576; // 1 MiB
  register('export', async item => {
    const saved = readSavedLibrary();
    const data = exportFolder(saved, item?.contextValue === 'folder' ? menuFolder(saved, item).name : undefined);
    let bytes = Buffer.from(JSON.stringify(data, null, 2) + '\n');
    if (bytes.length > maxBytes) bytes = Buffer.from(JSON.stringify(data));
    if (bytes.length > maxBytes) throw new Error('Backup exceeds 1 MB. Export individual folders instead.');
    const uri = await window.showSaveDialog({ filters, title: withSource('Export folders') });
    if (uri) await workspace.fs.writeFile(uri, bytes);
  });
  register('import', async () => {
    const [uri] = await window.showOpenDialog({ filters, title: withSource('Import folders'), canSelectMany: false }) || [];
    if (!uri) return;
    if ((await workspace.fs.stat(uri)).size > maxBytes) throw new Error('Choose a file up to 1 MB.');
    const data = JSON.parse(Buffer.from(await workspace.fs.readFile(uri)).toString('utf8'));
    const saved = readSavedLibrary();
    const library = mergeLibrary(saved, data, self);
    const detail = 'Matching folders will be combined. No extensions will be installed or removed.';
    if (await confirm(`Import ${data.folders.length} folders and ${data.presets.length} presets?`, detail, 'Import')) await save(saved, library);
  });
}
