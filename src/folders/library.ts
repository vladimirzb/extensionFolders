import type { Uri } from 'vscode';
import { validIcon } from './icons';

export interface Folder { id?: string; name: string; parent?: string; extensions: string[]; icon?: string }
export interface Preset { name: string; folders: string[] }
export interface Library {
  version: 1;
  folders: Folder[];
  presets: Preset[];
  pinned: string[];
}
export interface InstalledExtension {
  id: string;
  label: string;
  version?: string;
  icon?: { root: string; path: string } | null;
  keywords?: unknown;
  languages?: string[];
  theme?: 'Color Themes' | 'Icon Themes' | 'Product Icons';
  categories?: string[];
  dependencies: string[];
  pack: string[];
}
export type Inventory = Map<string, InstalledExtension>;
export type FolderOrder = 'original' | 'az' | 'za' | 'most' | 'fewest';
/** The sidebar uses library for display. Edits start from saved, which also contains unavailable tools. */
export interface Snapshot {
  library: Library;
  saved: Library;
  order: FolderOrder;
  names: string[];
  installed: Inventory;
  iconRoots: Uri[];
  paused: string[];
  stale: boolean;
}

const starterTools = {
  'Next.js': { 'dbaeumer.vscode-eslint': 'ESLint', 'esbenp.prettier-vscode': 'Prettier', 'bradlc.vscode-tailwindcss': 'Tailwind CSS' },
  Python: { 'ms-python.python': 'Python', 'ms-python.vscode-pylance': 'Pylance', 'charliermarsh.ruff': 'Ruff' },
  Rust: { 'rust-lang.rust-analyzer': 'rust-analyzer', 'vadimcn.vscode-lldb': 'CodeLLDB' },
  'C / C++': { 'ms-vscode.cpptools': 'C/C++', 'ms-vscode.cmake-tools': 'CMake Tools' }
};
const starters = Object.entries(starterTools).map(([name, tools]) => ({ name, extensions: Object.keys(tools) }));
const titles = new Map(Object.values(starterTools).flatMap(tools => Object.entries(tools)));
export const title = (id: string, installed: Inventory) => titles.get(id) ?? installed.get(id)?.label ?? id;

export function availableLibrary(installed: Inventory, saved?: Library): Library {
  const available = (ids: string[]) => ids.filter(id => installed.has(id));
  return {
    version: 1,
    folders: (saved?.folders ?? starters).map(folder => ({ ...folder, extensions: available(folder.extensions) })),
    // Keep the version 1 field for round trips with older builds.
    pinned: available(saved?.pinned ?? []),
    presets: saved?.presets ?? []
  };
}

export function uncategorized(library: Library, installed: Inventory) {
  const remaining = new Set(installed.keys());
  for (const folder of library.folders) {
    for (const id of folder.extensions) remaining.delete(id);
  }
  return [...remaining];
}

export const unique = (values: string[]) => [...new Set(values)];

// Older workspaces may first reopen after a rename. Keep their original sidebar IDs.
export const legacyId = (name: string) => 'folder:' + name;
export const folderId = (folder: Folder) => folder.id ?? legacyId(folder.name);

export function folderById(library: Library, id: string) {
  const folder = library.folders.find(f => folderId(f) === id);
  if (!folder) throw new Error('This folder no longer exists. Select a folder again.');
  return folder;
}

export function rename(library: Library, entry: Folder | Preset, name: string) {
  const old = entry.name;
  entry.name = name;
  if (!('extensions' in entry)) return;
  for (const child of library.folders) if (child.parent === old) child.parent = name;
  for (const preset of library.presets) preset.folders = preset.folders.map(n => n === old ? name : n);
}

const compareNames = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// Count shared tools once. Folding children into parents avoids rescanning each nested branch for its badge.
function branchCounts(ordered: Folder[]) {
  const pending = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  for (let i = ordered.length - 1; i >= 0; i--) {
    const { name, parent, extensions } = ordered[i];
    let tools = pending.get(name) ?? new Set<string>();
    pending.delete(name);
    for (const id of extensions) tools.add(id);
    counts.set(name, tools.size);
    if (!parent) continue;
    let siblings = pending.get(parent);
    if (siblings) {
      if (siblings.size > tools.size) [tools, siblings] = [siblings, tools];
      for (const id of siblings) tools.add(id);
    }
    pending.set(parent, tools);
  }
  return counts;
}

export function indexFolders(folders: Folder[], order: FolderOrder = 'original') {
  const byName = new Map<string, Folder>();
  const children = new Map<string | undefined, Folder[]>();
  for (const folder of folders) {
    byName.set(folder.name, folder);
    if (!children.has(folder.parent)) children.set(folder.parent, []);
    children.get(folder.parent)!.push(folder);
  }
  let counts: Map<string, number> | undefined;
  function count(folder: Folder) {
    if (!children.has(folder.name)) return folder.extensions.length;
    counts ??= branchCounts(tree());
    return counts.get(folder.name)!;
  }
  function members(folder: Folder) {
    if (!children.has(folder.name)) return folder.extensions;
    return unique(tree(folder.name).flatMap(f => f.extensions));
  }
  // Sort only the sibling lists so exports and the saved order stay intact.
  if (order !== 'original') {
    for (const siblings of children.values()) siblings.sort((a, b) => {
      if (order === 'most' || order === 'fewest') {
        const difference = count(a) - count(b);
        if (difference) return order === 'most' ? -difference : difference;
      }
      const name = compareNames.compare(a.name, b.name);
      return order === 'za' ? -name : name;
    });
  }
  function tree(root?: string): Folder[] {
    const start = root && byName.get(root);
    if (root && !start) return [];
    const stack = start ? [start] : [...(children.get(undefined) ?? [])].reverse();
    const ordered: Folder[] = [];
    while (stack.length && ordered.length < folders.length) {
      const folder = stack.pop()!;
      ordered.push(folder);
      const nested = children.get(folder.name);
      if (nested) for (let i = nested.length - 1; i >= 0; i--) stack.push(nested[i]);
    }
    if (stack.length || (!root && ordered.length !== folders.length)) {
      throw new Error('Every folder needs a valid parent or a place at the top level. Folders cannot contain themselves.');
    }
    return ordered;
  }
  const isContainer = (f: Folder) => !f.extensions.length && children.has(f.name);
  return { byName, children, tree, members, count, isContainer };
}

export function folderTree(folders: Folder[], root?: string) {
  return indexFolders(folders).tree(root);
}

export function moveFolders(folders: Folder[], names: string[], parent?: string) {
  // Move only the topmost selected folders. Their children already point to the right parents.
  const moving = new Set(names);
  const roots: Folder[] = [];
  for (const folder of folderTree(folders)) {
    if (folder.parent && moving.has(folder.parent)) moving.add(folder.name);
    else if (moving.has(folder.name)) roots.push(folder);
  }
  if (parent && moving.has(parent)) throw new Error('A folder cannot be moved inside itself or its subfolders.');
  if (parent && !folders.some(f => f.name === parent)) throw new Error('The destination folder no longer exists.');
  for (const folder of roots) {
    if (parent) folder.parent = parent;
    else delete folder.parent;
  }
}

export function deleteFolders(library: Library, names: Set<string>) {
  // Visit parents first so a surviving child skips any number of deleted ancestors.
  const parents = new Map<string, string | undefined>();
  for (const folder of folderTree(library.folders)) {
    if (folder.parent && parents.has(folder.parent)) folder.parent = parents.get(folder.parent);
    if (names.has(folder.name)) parents.set(folder.name, folder.parent);
  }
  library.folders = library.folders.filter(folder => !names.has(folder.name));
  for (const preset of library.presets) preset.folders = preset.folders.filter(name => !names.has(name));
  library.presets = library.presets.filter(preset => preset.folders.length);
}

export function exportFolder(library: Library, name?: string): Library {
  const source = name ? folderTree(library.folders, name) : library.folders;
  const folders = source.map(folder => ({ ...folder }));
  for (const folder of folders) delete folder.id;
  if (!name) return { ...library, folders };
  if (!folders.length) throw new Error('This folder no longer exists.');
  delete folders[0].parent;
  return { version: 1, folders, pinned: [], presets: [] };
}

const maxExtensionIdLength = 160;
const maxNameLength = 48;
export const validExtensionId = (value: unknown): value is string => typeof value === 'string' && value.length <= maxExtensionIdLength &&
  /^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9_-]*$/i.test(value);

export function extensionIds(values: unknown, self: string) {
  if (!Array.isArray(values) || !values.every(validExtensionId)) {
    throw new Error('Expected extension IDs in publisher.name format.');
  }
  const ids = unique(values.map(value => value.toLowerCase()));
  if (ids.some(id => id === self || id.startsWith('vscode.'))) {
    throw new Error('Built-in extensions and Extension Folders cannot be managed.');
  }
  return ids;
}

export function nameError(name: unknown, library?: Pick<Library, 'folders' | 'presets'>, except?: Folder | Preset) {
  if (typeof name !== 'string' || !name.trim() || name.length > maxNameLength || name.includes('$(') ||
      [...name].some(char => char < ' ' || char === '\x7f')) {
    return `Enter a name of 1–${maxNameLength} printable characters.`;
  }
  const key = name.trim().toLowerCase();
  const taken = (item: Folder | Preset) => item !== except && item.name.toLowerCase() === key;
  if (key === 'uncategorized' || key === 'all extensions' || library?.folders.some(taken) || library?.presets.some(taken)) {
    return 'That name is already in use.';
  }
}

function importedFolder(entry: Partial<Folder>, name: string, self: string) {
  const folder: Folder = { name, extensions: extensionIds(entry.extensions, self) };
  const { icon, parent } = entry;
  if (icon !== undefined && !validIcon(icon)) throw new Error('Invalid folder icon.');
  if (parent !== undefined && (typeof parent !== 'string' || !parent || parent !== parent.trim())) {
    throw new Error('Invalid parent folder.');
  }
  if (parent) folder.parent = parent;
  if (icon) folder.icon = icon;
  return folder;
}

type ImportNames = Map<string, Folder | Preset>;

function validateImportName<T extends { name?: string }>(entry: T | null): asserts entry is T & { name: string } {
  const name = entry?.name;
  const error = nameError(name);
  if (error || !name || name !== name.trim()) throw new Error(error || 'Invalid folder or preset name.');
}

function mergeFolder(result: Library, entry: Partial<Folder> | null, self: string, names: ImportNames) {
  validateImportName(entry);
  const { name } = entry;
  const old = names.get(name.toLowerCase());
  if (old && (old.name !== name || !('extensions' in old))) throw new Error('That name is already in use.');
  const folder = importedFolder(entry, name, self);
  if (old) {
    if (folder.parent && old.parent !== folder.parent) throw new Error(`“${name}” already exists in a different location.`);
    old.extensions = unique([...old.extensions, ...folder.extensions]);
    if (!old.icon && folder.icon) old.icon = folder.icon;
  } else {
    result.folders.push(folder);
    names.set(name.toLowerCase(), folder);
  }
}

function mergePreset(result: Library, entry: Partial<Preset> | null, names: ImportNames, available: Set<string>) {
  validateImportName(entry);
  const { name } = entry;
  if (!Array.isArray(entry.folders) || !entry.folders.length || entry.folders.some(folder => !available.has(folder))) {
    throw new Error('A preset has an invalid folder reference.');
  }
  const old = names.get(name.toLowerCase());
  if (old && (old.name !== name || !('folders' in old))) throw new Error('That name is already in use.');
  const preset = { name, folders: unique(entry.folders) };
  if (old && !same(old.folders, preset.folders)) throw new Error(`A different “${name}” preset already exists.`);
  if (!old) {
    result.presets.push(preset);
    names.set(name.toLowerCase(), preset);
  }
}

export function mergeLibrary(library: Library, data: unknown, self: string) {
  if (!data || typeof data !== 'object' || !('version' in data) || data.version !== 1 ||
      !('folders' in data) || !Array.isArray(data.folders) || !('presets' in data) || !Array.isArray(data.presets)) {
    throw new Error('Choose a version 1 Extension Folders export.');
  }
  const result = structuredClone(library);
  if ('pinned' in data && data.pinned !== undefined) result.pinned = unique([...(result.pinned ?? []), ...extensionIds(data.pinned, self)]);
  // Exact names merge. Case-only conflicts and collisions between presets and folders still fail.
  const names: ImportNames = new Map([...result.folders, ...result.presets].map(item => [item.name.toLowerCase(), item]));
  for (const entry of data.folders) mergeFolder(result, entry, self, names);
  const available = new Set(folderTree(result.folders).map(f => f.name));
  for (const entry of data.presets) mergePreset(result, entry, names, available);
  return result;
}

export function same(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  const values = new Set(b);
  return a.every(value => values.has(value));
}

// Keep dependencies of anything outside the proposed operation, including indirect ones.
export function protectDependencies(candidates: Set<string>, installed: Inventory) {
  const queue = [...installed.keys()].filter(id => !candidates.has(id));
  for (const id of queue) {
    for (const dependency of installed.get(id)!.dependencies) {
      if (candidates.delete(dependency)) queue.push(dependency);
    }
  }
}

export function uninstallPlan(library: Library, folder: Folder, installed: Inventory) {
  const other = library.folders.filter(f => f.name !== folder.name);
  const shared = new Set(other.flatMap(f => f.extensions));
  const available = folder.extensions.filter(id => installed.has(id));
  const remove = new Set(available.filter(id => !shared.has(id)));
  // VS Code may recursively uninstall pack members. Keep packs that reach outside the preview.
  let before;
  do {
    before = remove.size;
    protectDependencies(remove, installed);
    for (const id of remove) {
      if (installed.get(id)!.pack.some(child => !remove.has(child))) remove.delete(id);
    }
  } while (remove.size !== before);

  // Uninstall tools before the dependencies they need, even when both are in the same folder.
  const ordered: string[] = [];
  const visited = new Set<string>();
  function visit(id: string) {
    if (visited.has(id)) return;
    visited.add(id);
    // Removing a pack can take every nested member with it in the same operation.
    const batch = new Set([id]);
    for (const member of batch) {
      for (const child of installed.get(member)!.pack) batch.add(child);
    }
    for (const other of remove) {
      if (!batch.has(other) && installed.get(other)!.dependencies.some(dep => batch.has(dep))) visit(other);
    }
    ordered.push(id);
  }
  for (const id of remove) visit(id);
  return { remove: ordered, kept: available.filter(id => !remove.has(id)) };
}
