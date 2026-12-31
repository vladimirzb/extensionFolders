import { folderId, folderTree, indexFolders, protectDependencies, same, type Inventory, type Library } from './library';

// 'all' follows new folders. An empty list explicitly turns every managed folder off.
export type FolderSelection = 'all' | string[];

export function selectedIds(library: Library, names: string[]) {
  const selected = new Set(names);
  const ids = library.folders.filter(f => selected.has(f.name)).map(folderId);
  if (ids.length !== selected.size) throw new Error('A selected folder no longer exists. Choose folders again.');
  return ids;
}

export function selectedNames(library: Library, ids: FolderSelection) {
  if (ids === 'all') return library.folders.map(folder => folder.name);
  const selected = new Set(ids);
  return library.folders.filter(folder => selected.has(folderId(folder))).map(folder => folder.name);
}

// Derive checks for empty parents without changing which folders a delete or a move targets.
export function normalizeChecks(library: Library, names: string[]) {
  if (!names.length || names.length === library.folders.length || !library.folders.some(f => f.parent)) return names;
  const index = indexFolders(library.folders);
  const rows = index.tree().map(f => ({ id: f.name, parent: f.parent, container: index.isContainer(f) }));
  return [...syncContainers(rows, new Set(names))];
}

export function undoNames(library: Library, previous?: FolderSelection) {
  if (!previous) return;
  const names = normalizeChecks(library, selectedNames(library, previous));
  // Deleting the last folder in an old selection must not turn Undo into Disable all.
  if (previous === 'all' || !previous.length || names.length) return names;
}

export function previousNames(library: Library, previous: FolderSelection) {
  const names = undoNames(library, previous);
  if (!names) throw new Error('The previous folders no longer exist.');
  return names;
}

export function describe(library: Library, names: string[]) {
  if (!library.folders.length) return 'No folders';
  if (!names.length) return 'All folders off';
  const preset = library.presets.find(p => same(p.folders, names));
  if (preset) return preset.name;
  if (names.length === 1) return names[0];
  const root = library.folders.find(f => names.includes(f.name) && (!f.parent || !names.includes(f.parent)));
  if (root && same(names, folderTree(library.folders, root.name).map(f => f.name))) return root.name;
  if (names.length === library.folders.length) return 'All folders';
  return names.join(' + ');
}

type CheckFolder = { id: string; parent?: string; container?: boolean };

// Both pickers supply parents first. Only changed branches override a child's individual choice.
export function cascadeChecks(folders: readonly CheckFolder[], before: Set<string>, next: Set<string>) {
  const changed = new Map<string, boolean>();
  for (const { id, parent } of folders) {
    const inherited = parent && changed.get(parent);
    if (inherited === true) next.add(id);
    else if (inherited === false) next.delete(id);
    else if (before.has(id) === next.has(id)) continue;
    changed.set(id, next.has(id));
  }
  return syncContainers(folders, next, changed);
}

// Empty parents follow their children after regrouping as well as after a click.
export function syncContainers(folders: readonly CheckFolder[], next: Set<string>, changed?: Map<string, boolean>) {
  const incomplete = new Set<string>();
  for (let i = folders.length - 1; i >= 0; --i) {
    const { id, parent, container } = folders[i];
    if (container && (!changed || changed.has(id))) {
      if (incomplete.has(id)) next.delete(id);
      else next.add(id);
    }
    if (!parent) continue;
    if (!next.has(id) || incomplete.has(id)) incomplete.add(parent);
    if (changed?.has(id)) changed.set(parent, true);
  }
  return next;
}

export function extensionsToPause(library: Library, names: string[], installed: Inventory) {
  const selected = new Set(names);
  const checked = library.folders.filter(f => selected.has(f.name));
  if (checked.length !== selected.size) throw new Error('A selected folder no longer exists. Choose folders again.');
  if (checked.length === library.folders.length) return [];
  // Start with folder members only. Uncategorized tools stay on, as do tools in any checked folder.
  const wanted = new Set(checked.flatMap(f => f.extensions));
  const pause = new Set(library.folders.flatMap(f => f.extensions)
    .filter(id => installed.has(id) && !wanted.has(id)));
  protectDependencies(pause, installed);
  return [...pause];
}
