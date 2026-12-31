import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { conflict, updateProfile } from '../profiles/state';
import { reportError } from '../sidebar/pickers';
import type { manageExtensions } from '../workspace/extensions';
import { readSelection, writeSelection } from '../workspace/window';
import { availableLibrary, folderId, same, type FolderOrder, type Inventory, type Library, type Snapshot } from './library';
import { extensionsToPause, normalizeChecks, selectedNames } from './selection';
import { libraryFromTags, type Preferences } from './tags';

export const libraryKey = 'library';
const saveTimeoutMs = 1000;
const retryIntervalMs = 25;
export type FolderStore = Awaited<ReturnType<typeof openLibrary>>;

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
  if (!inheritedPause && !fallback && !context.globalState.get(libraryKey) && !context.globalState.get<string[]>('seenExtensions')?.length) {
    const installed = inventory().installed;
    const empty: Library = { version: 1, folders: [], pinned: [], presets: [] };
    fallback = libraryFromTags(empty, installed, await vscode.languages.getLanguages(), preferences()) ?? empty;
    await updateProfile(context, () => {
      if (!context.globalState.get(libraryKey) && !context.globalState.get('starterLibrary')) return { starterLibrary: fallback };
    }).catch(reportError);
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
    const names = normalizeChecks(library, selectedNames(library, state.ids));
    library.presets = library.presets.map(p => ({ ...p, folders: normalizeChecks(library, p.folders) }));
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
    await updateProfile(context, () => {
      checkLibrary(before);
      return { [libraryKey]: library, starterLibrary: undefined };
    }, { layout: true });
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
