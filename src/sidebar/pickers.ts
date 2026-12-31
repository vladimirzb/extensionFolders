import * as vscode from 'vscode';
import {
  folderId, indexFolders, nameError, same, title,
  type Folder, type FolderOrder, type Library, type Preset, type Snapshot
} from '../folders/library';
import { cascadeChecks, selectedIds } from '../folders/selection';
import { folderIcon } from './rows';

const { window } = vscode;

// VS Code can hide the notification source and omits it from modal dialogs.
const source = 'Extension Folders · ';
export const withSource = (message: string) => message.startsWith(source) ? message : source + message;

// Notifications must not block the next command while they wait for dismissal.
export const info = (message: string) => { void window.showInformationMessage(withSource(message)); };
export function reportError(error: unknown) {
  if (error instanceof vscode.CancellationError) return;
  void window.showErrorMessage(withSource(error instanceof Error ? error.message : String(error)));
}

export const confirm = async (message: string, detail: string, action: string) =>
  await window.showWarningMessage(withSource(message), { modal: true, detail }, action) === action;

export function askName(library: Library, entry: Folder | Preset | undefined, prompt: string) {
  return window.showInputBox({ title: withSource(prompt), value: entry?.name, validateInput: name => nameError(name, library, entry) });
}

export function chooseOrder(current: FolderOrder) {
  const options = [
    { order: 'az', label: 'Name (A–Z)' },
    { order: 'za', label: 'Name (Z–A)' },
    { order: 'most', label: 'Most extensions first' },
    { order: 'fewest', label: 'Fewest extensions first' },
    { order: 'original', label: 'Original order' }
  ] satisfies { order: FolderOrder; label: string }[];
  return window.showQuickPick(options.map(item => ({
    ...item, description: item.order === current ? '$(check) Current' : ''
  })), { title: withSource('Sort folders by'), placeHolder: 'Counts include subfolders and count shared extensions once' });
}

type FolderChoice = vscode.QuickPickItem & { id: string; parent?: string; container: boolean };

export function folderChoices({ library, order }: Snapshot): FolderChoice[] {
  const index = indexFolders(library.folders, order);
  return index.tree().map(f => ({
    label: f.name, description: f.parent, id: folderId(f), container: index.isContainer(f),
    parent: f.parent && folderId(index.byName.get(f.parent)!)
  }));
}

export function chooseFolders(state: Snapshot, title: string) {
  const picker = window.createQuickPick<FolderChoice>();
  picker.title = withSource(title);
  picker.placeholder = 'Check a folder to include its subfolders. Uncheck any you want to skip.';
  picker.canSelectMany = true;
  picker.items = folderChoices(state);
  picker.selectedItems = picker.items.filter(item => state.names.includes(item.label));
  let previous = new Set(picker.selectedItems.map(item => item.id));
  picker.onDidChangeSelection(items => {
    previous = cascadeChecks(picker.items, previous, new Set(items.map(item => item.id)));
    if (previous.size !== items.length || items.some(item => !previous.has(item.id))) {
      picker.selectedItems = picker.items.filter(item => previous.has(item.id));
    }
  });
  return new Promise<string[] | undefined>(resolve => {
    picker.onDidAccept(() => {
      resolve(picker.selectedItems.map(item => item.id));
      picker.hide();
    });
    picker.onDidHide(() => {
      picker.dispose();
      resolve(undefined);
    });
    picker.show();
  });
}

export async function pick(context: vscode.ExtensionContext, { library, order, installed, names, stale }: Snapshot) {
  const items: (vscode.QuickPickItem & { folderIds?: string[]; action?: 'combine' | 'manage' })[] = [];
  const current = selectedIds(library, names);
  const activeLabel = stale ? 'Reapply' : '$(check) Active';
  function option(label: string, folderIds: string[], detail: string, icon: vscode.ThemeIcon | vscode.Uri) {
    const active = same(folderIds, current) && !items.some(item => item.description === activeLabel);
    return { label, iconPath: icon, description: active ? activeLabel : '', detail, folderIds };
  }
  const index = indexFolders(library.folders, order);
  for (const folder of index.tree()) {
    const tools = folder.extensions.map(id => title(id, installed)).join(' · ');
    const branch = index.tree(folder.name).map(folderId);
    const detail = [folder.parent, tools, branch.length > 1 ? 'Includes subfolders' : ''].filter(Boolean).join(' · ');
    const icon = folderIcon(context, folder, installed, names.includes(folder.name));
    items.push(option(folder.name, branch, detail || 'Empty folder', icon));
  }
  if (library.presets.length) {
    items.push({ label: 'Presets', kind: vscode.QuickPickItemKind.Separator });
    for (const preset of library.presets) {
      const ids = selectedIds(library, preset.folders);
      items.push(option(preset.name, ids, preset.folders.join(' + '), new vscode.ThemeIcon('layers')));
    }
  }
  const all = library.folders.map(folderId);
  if (current.length && current.length < all.length && !items.some(item => item.folderIds && same(current, item.folderIds))) {
    items.unshift(option(names.join(' + '), current, 'Current combination', new vscode.ThemeIcon('layers')));
  }
  items.push({ label: 'Manage', kind: vscode.QuickPickItemKind.Separator },
    { label: '$(checklist) Choose multiple folders…', action: 'combine' },
    option('Enable all folders', all, 'Check all folders and restore paused extensions', new vscode.ThemeIcon('extensions')));
  if (all.length) items.push(option('Disable all folders', [], 'Pause folder extensions except required dependencies', new vscode.ThemeIcon('debug-pause')));
  items.push({ label: '$(folder-opened) Manage folders…', action: 'manage' });
  return window.showQuickPick(items, {
    title: withSource('Switch folder'), placeHolder: 'Choose a folder or preset', matchOnDetail: true
  });
}
