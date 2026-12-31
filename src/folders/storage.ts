import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import type { manageExtensions } from '../workspace/extensions';
import { profileKey, readSelection, writeSelection } from '../workspace/window';
import { availableLibrary, folderId, same, type FolderOrder, type Inventory, type Library, type Snapshot } from './library';
import { extensionsToPause, selectedNames } from './selection';
import { libraryFromTags, type Preferences } from './tags';

export const libraryKey = 'library';
const saveTimeoutMs = 1000;
const retryIntervalMs = 25;
export type FolderStore = Awaited<ReturnType<typeof openLibrary>>;

const conflict = 'Your folders changed in another window. Review the updated list and try again.';
const revisionKey = 'libraryRevision';

async function readStamp(path: string) {
  try {
    return JSON.parse(await fs.readFile(path, 'utf8')) as { pid: number; revision: number };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function claimSave(lock: string, revision: number) {
  try {
    await fs.writeFile(lock, JSON.stringify({ pid: process.pid, revision }), { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    // A slow save still owns the lock. Only reclaim it if its host has exited.
    try {
      const owner = await readStamp(lock);
      if (owner) process.kill(owner.pid, 0);
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ESRCH') await fs.rm(lock, { force: true });
    }
    throw new Error('Another window was saving folders. Review the list and try again.', { cause: error });
  }
}

// Each host caches globalState. Keep a local revision beside the synced layout to detect delayed updates.
async function saveInProfile(context: vscode.ExtensionContext, library: Library, check: () => void) {
  const dir = context.globalStorageUri.fsPath;
  const stamp = join(dir, 'library-' + encodeURIComponent(profileKey(context)));
  const lock = stamp + '.lock';
  await fs.mkdir(dir, { recursive: true });
  const revision = context.globalState.get<number>(revisionKey) ?? 0;
  await claimSave(lock, revision + 1);
  try {
    const last = await readStamp(stamp);
    if (last && last.revision > revision) throw new Error(conflict);
    check();
    await Promise.all([
      context.globalState.update(libraryKey, library),
      context.globalState.update(revisionKey, revision + 1),
      context.globalState.get('starterLibrary') && context.globalState.update('starterLibrary', undefined)
    ]);
    await fs.rename(lock, stamp);
  } catch (error) {
    await fs.rm(lock, { force: true });
    throw error;
  }
}

export async function openLibrary(
  context: vscode.ExtensionContext,
  inheritedPause: boolean,
  inventory: ReturnType<typeof manageExtensions>['inventory'],
  refresh: (resetSelection?: boolean, expand?: string) => void
) {
  const selection = () => readSelection(context);
  const folderOrder = () => context.globalState.get<FolderOrder>('folderOrder') ?? 'original';
  const preferences = () => ({ ...context.globalState.get<Preferences>('suggestionChoices') });

  // Keep generated defaults local until the first edit, so they cannot overwrite an arriving sync.
  let fallback = context.globalState.get<Library>('starterLibrary');
  if (!fallback && !context.globalState.get(libraryKey) && !context.globalState.get<string[]>('seenExtensions')?.length) {
    const installed = inventory().installed;
    const empty: Library = { version: 1, folders: [], pinned: [], presets: [] };
    fallback = libraryFromTags(empty, installed, await vscode.languages.getLanguages(), preferences()) ?? empty;
    if (!inheritedPause) await context.globalState.update('starterLibrary', fallback);
  }

  function readSavedLibrary(installed?: Inventory): Library {
    const source = context.globalState.get<Library>(libraryKey) ?? fallback ?? availableLibrary(installed ?? inventory().installed);
    return { ...source, folders: source.folders.map(f => f.id ? f : { ...f, id: folderId(f) }) };
  }

  // Commands and the sidebar both need a fresh view after installs, switches or edits in another window.
  function snapshot(): Snapshot {
    const state = selection();
    const { installed, paused, iconRoots } = inventory(state);
    const saved = readSavedLibrary(installed);
    const library = availableLibrary(installed, saved);
    const names = selectedNames(library, state.ids);
    // Reapply appears when the selected folders now require a different set of paused tools.
    const stale = inheritedPause || !same(extensionsToPause(library, names, installed), paused);
    return { library, saved, order: folderOrder(), names, installed, paused, iconRoots, stale };
  }

  // A second window may have edited the shared library while a dialog was open.
  function checkLibrary(expected: Library) {
    if (isDeepStrictEqual(expected, readSavedLibrary())) return;
    refresh();
    throw new Error(conflict);
  }

  let lastSave = 0;
  // VS Code can briefly replay an earlier globalState during startup. Never chain CLI edits off that copy.
  async function checkRecentSave() {
    const deadline = lastSave + saveTimeoutMs;
    if (Date.now() >= deadline) return;
    const expected = JSON.stringify(fallback);
    while (JSON.stringify(context.globalState.get(libraryKey)) !== expected) {
      if (Date.now() >= deadline) throw new Error('The saved layout changed. Run ef list before retrying.');
      await delay(retryIntervalMs);
    }
  }

  async function save(before: Library, library: Library, expand?: string, resetSelection = false) {
    // Keep IDs stable so renaming a folder preserves workspace selections and undo history.
    for (const folder of library.folders) folder.id ??= randomUUID();
    await saveInProfile(context, library, () => checkLibrary(before));
    fallback = library;
    lastSave = Date.now();
    if (resetSelection) await writeSelection(context, { ids: 'all', paused: selection().paused });
    refresh(resetSelection, expand);
  }

  return {
    inventory, inheritedPause, selection, folderOrder, preferences,
    readSavedLibrary, snapshot, checkLibrary, checkRecentSave, save
  };
}
