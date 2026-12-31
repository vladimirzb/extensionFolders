import * as vscode from 'vscode';
import { isDeepStrictEqual } from 'node:util';
import { same, type Snapshot } from '../folders/library';
import { describe, extensionsToPause, normalizeChecks, previousNames, selectedIds, selectedNames, undoNames } from '../folders/selection';
import type { FolderStore } from '../folders/storage';
import { chooseFolders, confirm, info, pick, reportError, withSource } from '../sidebar/pickers';
import type { createView } from '../sidebar/view';
import { launchOptions, reopen, writeSelection, type Selection } from './window';

export function createSwitcher(context: vscode.ExtensionContext, store: FolderStore, view: ReturnType<typeof createView>) {
  const { window, commands } = vscode;
  const { checkLibrary, inheritedPause, inventory, readSavedLibrary, selection, snapshot } = store;
  const { refresh, isVisible } = view;

  function notify({ names, stale, library }: Snapshot) {
    if (stale) {
      void window.showWarningMessage(withSource('The selection changed. Review the folders and reapply.'));
      return;
    }
    const message = describe(library, names) + (names.length ? ' enabled' : '');
    const state = selection();
    if (!undoNames(library, state.previous)) return info(message);
    void window.showInformationMessage(withSource(message), 'Undo').then(choice => {
      if (choice && isDeepStrictEqual(state.ids, selection().ids)) return commands.executeCommand('extensionFolders.undo');
    }).then(undefined, reportError);
  }

  // Apply, presets and Undo all use the same switching rules.
  async function apply(ids: string[], undo = false, beforeClose?: () => Promise<void>) {
    const before = snapshot();
    const { library, paused, installed } = before;
    const requested = selectedNames(library, ids);
    if (requested.length !== ids.length) throw new Error('A selected folder no longer exists. Choose folders again.');
    const names = normalizeChecks(library, requested);
    const unchanged = same(before.names, names);
    const state = selection();
    const all = names.length === library.folders.length;
    if (!undo && !before.stale && unchanged) {
      if (all && state.ids !== 'all') await writeSelection(context, { ...state, ids: 'all' });
      return;
    }
    const pause = extensionsToPause(library, names, installed);
    // Keep the metadata needed to display paused extensions after VS Code hides them.
    const next: Selection = { ids: all ? 'all' : selectedIds(library, names), paused: pause.map(id => installed.get(id)!) };
    if (!undo) next.previous = unchanged ? state.previous : state.ids;
    // Different folder combinations can enable the same tools. Only changed pause lists need a reopen.
    if (!inheritedPause && same(pause, paused)) {
      await writeSelection(context, next);
      notify(refresh());
      return;
    }
    await reopenForSwitch(before, next, 'Reopen this workspace with ' + describe(library, names) + '?', beforeClose);
  }

  function finishProfileSwitch() {
    return reopenForSwitch(snapshot(), selection(), 'Reopen this workspace to finish switching profiles?');
  }

  async function reopenForSwitch(before: Snapshot, next: Selection, message: string, beforeClose?: () => Promise<void>) {
    const options = launchOptions(context);
    const pause = next.paused.map(ext => ext.id);
    const detail = [
      beforeClose ? 'Requested by ef. Check that any agent you need will stay available.' : '',
      'Save your work first. Reopening may interrupt terminals, tasks and debugging.',
      pause.length ? 'Pause in this window only (' + pause.length + ')\n' + pause.join('\n') : 'Restore all extensions paused in this window.',
      'Your saved extension settings will stay unchanged.'
    ].filter(Boolean).join('\n\n');
    if (!await confirm(message, detail, 'Switch')) {
      if (beforeClose) throw new Error('Switch cancelled.');
      return;
    }
    checkLibrary(before.saved);
    if (!isDeepStrictEqual(before.installed, inventory().installed)) throw new Error('Extensions changed. Review the selection again.');
    // Save the selection only when resume() sees the original project again.
    await reopen(context, options, { ...next, showFolders: isVisible() }, beforeClose);
  }

  async function combine() {
    const chosen = await chooseFolders(snapshot(), 'Switch folders');
    if (chosen) await apply(chosen);
  }

  async function switchFolders(item?: { folderIds?: string[] } | string[]) {
    if (Array.isArray(item)) return apply(selectedIds(readSavedLibrary(), item));
    if (Array.isArray(item?.folderIds)) return apply(item.folderIds);
    const choice = await pick(context, snapshot());
    if (!choice) return;
    if (choice.action === 'manage') return commands.executeCommand('extensionFolders.tree.focus');
    if (choice.action === 'combine') return combine();
    if (choice.folderIds) return apply(choice.folderIds);
  }

  function undo() {
    const { previous } = selection();
    if (!previous) return info('No switch to undo in this workspace.');
    const { library } = snapshot();
    return apply(selectedIds(library, previousNames(library, previous)), true);
  }

  return { apply, combine, finishProfileSwitch, notify, switchFolders, undo };
}
