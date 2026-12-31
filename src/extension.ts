import * as vscode from 'vscode';
import { isDeepStrictEqual } from 'node:util';
import { parseCli } from './cli/args';
import { marketplace } from './cli/marketplace';
import { registerCli } from './cli/host';
import { planCli } from './cli/plan';
import { menuFolder, registerFolders, type Register } from './folders/commands';
import { folderById, folderId, uninstallPlan, type Library } from './folders/library';
import { createOrganizer } from './folders/organize';
import { libraryKey, openLibrary, type FolderStore } from './folders/storage';
import { refreshPausedExtensions, uninstallScope } from './profiles/preview';
import { applyToAllProfiles, switchProfile, type Profile } from './profiles/registry';
import { recoverSaves, updateProfile } from './profiles/state';
import { chooseOrder, confirm, info, reportError } from './sidebar/pickers';
import { createView } from './sidebar/view';
import { manageExtensions } from './workspace/extensions';
import { createSwitcher } from './workspace/switch';
import { initializeProfile } from './workspace/window';

const { window, commands, extensions } = vscode;
const finishMessage = 'The previous profile still has extensions paused. Choose Finish profile switch in Extension Folders before continuing.';

/** VS Code calls this entry point on startup and again when a switch reopens the project. */
export async function activate(context: vscode.ExtensionContext) {
  // Only sync the layout. Local profile keys and workspace selections stay on this machine.
  context.globalState.setKeysForSync([libraryKey]);
  const { resumed, inheritedPause } = await initializeProfile(context);
  if (!inheritedPause) await refreshPausedExtensions(context);

  const self = context.extension.id.toLowerCase();
  const { inventory, changeExtensions } = manageExtensions(context, () => refresh());
  const store = await openLibrary(context, inheritedPause, inventory, (reset, expand) => refresh(reset, expand));
  const { folderOrder, snapshot } = store;
  const { run, register: command, exclusive } = commandRunner(context);
  // Inherited window flags hide part of this profile's inventory until the workspace reopens.
  const register: Register = inheritedPause ? name => command(name, () => info(finishMessage)) : command;
  const { registerFolder, move, reparent, setIcon } = registerFolders(store, register, self);

  const edit = async (action: () => Promise<void> | void) => inheritedPause ? info(finishMessage) : run(action);
  const view = createView(context, snapshot, {
    move: (items, target) => edit(() => move(items, target)),
    moveFolders: (ids, parent) => edit(() => reparent(ids, parent)),
    setIcon: (id, icon, previous) => edit(() => setIcon(id, icon, previous))
  }, inheritedPause);
  const { refresh, refreshProfiles, showIcons } = view;
  const { suggestNew, organize, autoCreate } = createOrganizer(context, store, view, run);
  const { apply, combine, finishProfileSwitch, notify, switchFolders, undo } = createSwitcher(context, store, view);

  command('switchProfile', (target?: Profile) => switchProfile(context, target));
  command('manageProfiles', () => commands.executeCommand('workbench.profiles.actions.manageProfiles'));
  command('createProfile', () => commands.executeCommand('workbench.profiles.actions.createProfile'));
  command('duplicateProfile', () => commands.executeCommand('workbench.profiles.actions.createFromCurrentProfile'));
  command('shareProfile', async () => {
    if (await applyToAllProfiles(context)) await refreshProfiles();
  });

  command('switch', inheritedPause ? finishProfileSwitch : switchFolders);
  register('combine', combine);
  register('undo', undo);

  register('organize', organize);
  register('autoCreate', autoCreate);
  command('recoverSaves', () => recoverSaves(context));
  register('sort', async () => {
    const current = folderOrder();
    const choice = await chooseOrder(current);
    if (!choice || choice.order === current) return;
    await updateProfile(context, () => ({ folderOrder: choice.order }));
    refresh();
  });

  register('changeIcon', item => {
    const { library, installed } = snapshot();
    showIcons(menuFolder(library, item), installed);
  });

  const { install, uninstall, installMissing } = installation(context, store, changeExtensions, refresh);
  registerFolder('install', install);
  registerFolder('uninstall', uninstall);
  const assigning = connectCli(context, store, exclusive, { apply, move, installMissing });

  context.subscriptions.push(window.onDidChangeWindowState(event => { if (event.focused) refresh(); }));
  if (resumed?.showFolders) await commands.executeCommand('extensionFolders.tree.focus', { preserveFocus: true });
  const state = refresh();
  if (resumed) notify(state);
  if (inheritedPause) {
    // Do not record a partial inventory before the previous profile's window flags are gone.
    void run(finishProfileSwitch);
    return;
  }
  context.subscriptions.push(extensions.onDidChange(() => suggestNew(refresh(), assigning()).catch(reportError)));
  await suggestNew(state, assigning()).catch(reportError);
}

function commandRunner(context: vscode.ExtensionContext) {
  let busy = false;
  async function exclusive<T>(action: () => T | Promise<T>): Promise<T> {
    if (busy) throw new Error('Extension Folders is busy. Finish the current action and try again.');
    busy = true;
    try {
      return await action();
    } finally {
      busy = false;
    }
  }
  // Do not queue clicks that could apply to a different layout after the current action.
  async function run<T>(action: () => T | Promise<T>, busyMessage?: string) {
    if (!busy) return exclusive(action).catch(reportError);
    info(busyMessage ?? 'Finish the current action and try again.');
  }
  const register: Register = (name, action) => context.subscriptions.push(
    commands.registerCommand('extensionFolders.' + name, item => run(() => action(item))));
  return { run, register, exclusive };
}

function installation(context: vscode.ExtensionContext, store: FolderStore,
  changeExtensions: ReturnType<typeof manageExtensions>['changeExtensions'], refresh: () => void) {
  const { snapshot, save, checkLibrary } = store;
  async function installMissing(saved: Library, missing: string[], message: string) {
    const detail = missing.join('\n') + '\n\nVS Code may install dependencies. If already installed but disabled, enable the extension in VS Code.';
    if (!await confirm(message, detail, 'Install')) return;
    checkLibrary(saved);
    return changeExtensions(missing, 'Install');
  }

  async function install(id: string) {
    const { saved, installed } = snapshot();
    const { name, extensions: members } = folderById(saved, id);
    const missing = members.filter(id => !installed.has(id));
    if (!missing.length) return info('All extensions in ' + name + ' are already installed.');
    const failures = await installMissing(saved, missing, `Install missing extensions for ${name}?`);
    if (!failures) return;
    if (failures.length) throw new Error(failures.join('\n'));
    info('Installed the missing extensions in ' + name + '.');
  }

  async function uninstall(id: string) {
    const { library, installed } = snapshot();
    const folder = folderById(library, id);
    const { name } = folder;
    const { remove, kept } = uninstallPlan(library, folder, installed);
    const keep = kept.length ? '\n\nKept because shared, required or part of a pack\n' + kept.join('\n') : '';
    if (!remove.length) return info('No extensions to uninstall.' + keep);
    const scope = await uninstallScope(context, remove);
    const detail = scope + keep + '\n\nFolder membership will be saved.';
    if (!await confirm('Uninstall extensions from ' + name + '?', detail, 'Uninstall')) return;
    // A tool may have become shared or required since the user saw the uninstall preview.
    const currentScope = await uninstallScope(context, remove);
    const current = snapshot();
    const target = current.library.folders.find(f => f.name === name && folderId(f) === id);
    if (!target || scope !== currentScope || !isDeepStrictEqual(uninstallPlan(current.library, target, current.installed), { remove, kept })) {
      refresh();
      return info('The uninstall list changed. Nothing was removed. Review the folder and try again.');
    }
    // Otherwise the first uninstall would also erase these tools from the generated starter folders.
    if (!context.globalState.get(libraryKey)) await save(current.saved, current.saved);
    const failures = await changeExtensions(remove, 'Uninstall', current.installed);
    if (failures.length) throw new Error(failures.join('\n'));
    info('Uninstalled extensions from ' + name + '. VS Code may require a reload.');
  }
  return { install, uninstall, installMissing };
}

type CliActions = {
  apply: ReturnType<typeof createSwitcher>['apply'];
  move: ReturnType<typeof registerFolders>['move'];
  installMissing: ReturnType<typeof installation>['installMissing'];
};

function connectCli(context: vscode.ExtensionContext, store: FolderStore,
  exclusive: ReturnType<typeof commandRunner>['exclusive'], { apply, move, installMissing }: CliActions) {
  const self = context.extension.id.toLowerCase();
  const { selection, snapshot, inheritedPause, save, checkRecentSave } = store;
  // Skip suggestions for extensions that ef is already assigning to a folder.
  let assigning: string[] = [];
  async function assignExtensions(saved: Library, missing: string[], add: string[], target?: string) {
    assigning = add;
    try {
      const folder = target && folderById(saved, target).name;
      const destination = folder ? ' for ' + folder : '';
      const failures = missing.length ? await installMissing(saved, missing, 'Install extensions' + destination + ' requested by ef?') : [];
      if (!failures) throw new Error('Install cancelled.');
      // A cancelled or partially failed batch can still leave usable tools installed.
      if (failures.length && add.length) {
        const { installed } = store.inventory();
        add = add.filter(id => installed.has(id));
      }
      if (add.length) await move(add.map(extensionId => ({ extensionId })), target, saved);
      if (failures.length) {
        if (add.length) failures.push(`Added to ${folder}: ${add.join(', ')}`);
        throw new Error(failures.join('\n'));
      }
    } finally {
      assigning = [];
    }
  }
  registerCli(context, async (argv, beforeReopen) => {
    if (inheritedPause) throw new Error(finishMessage);
    const options = parseCli(argv);
    // Read-only network requests must not block folder edits or switches.
    if (options.command === 'search' || options.command === 'info') {
      if (!['vscode', 'vscode-insiders'].includes(vscode.env.uriScheme)) {
        throw new Error('Marketplace lookups require Microsoft Visual Studio Code or VS Code Insiders.');
      }
      return marketplace(options, store.inventory().installed);
    }
    return exclusive(async () => {
      await checkRecentSave();
      const state = snapshot();
      const { reply, change } = planCli(options, state, { self, previous: selection().previous });
      if (!change) return reply;
      const { saved } = state;
      if (change.kind === 'switch') {
        await apply(change.ids, change.undo, () => beforeReopen(reply));
      } else if (change.kind === 'create') {
        const { name, parent } = change;
        await save(saved, { ...saved, folders: [...saved.folders, { name, parent, extensions: [] }] }, parent);
      } else {
        const { target, missing, add } = change;
        await assignExtensions(saved, missing, add, target);
      }
      if (change.kind !== 'switch') await checkRecentSave();
      return reply;
    });
  });
  return () => assigning;
}
