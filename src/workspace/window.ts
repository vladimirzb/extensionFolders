import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { extensionIds, folderId, legacyId, type InstalledExtension, type Library } from '../folders/library';
import type { FolderSelection } from '../folders/selection';
import { confirm, reportError, withSource } from '../sidebar/pickers';

export interface Selection {
  ids: FolderSelection;
  paused: InstalledExtension[];
  previous?: FolderSelection;
  showFolders?: boolean;
}

type LegacySelection = { names: string[]; previous?: string[]; paused: InstalledExtension[] };
type SavedSelection = Selection & { version?: number };
type LocalProfile = { key: string; legacy: boolean };
type WindowPause = { window: string; profile: string };

// VS Code shares workspaceState between profiles. Only globalState follows the active profile.
export async function initializeProfile(context: vscode.ExtensionContext) {
  const { globalState, workspaceState } = context;
  let profile = globalState.get<LocalProfile>('localProfile');
  if (!profile) {
    profile = { key: randomUUID(), legacy: !!(globalState.get('library') || globalState.get('seenExtensions')) };
    await globalState.update('localProfile', profile);
  }

  // Claim an older workspace's selection once, never when entering a brand-new profile.
  const previous = workspaceState.get<Selection | LegacySelection>('selection');
  const key = selectionKey(context);
  if (previous && profile.legacy && !workspaceState.get(key)) {
    const ids = 'names' in previous ? previous.names.map(legacyId) : previous.ids;
    const library = globalState.get<Library>('library');
    if (!library || ids === 'all' || !ids.length || library.folders.some(f => ids.includes(folderId(f)))) {
      await workspaceState.update(key, previous);
      await workspaceState.update('selection', undefined);
    }
  }

  // --disable-extension survives a native profile switch in the same VS Code window.
  const resumed = await resume(context);
  const window = context.logUri.toString();
  if (resumed) {
    await writeSelection(context, resumed);
    await workspaceState.update('windowPause', resumed.paused.length ? { window, profile: profile.key } : undefined);
  }
  const pause = workspaceState.get<WindowPause>('windowPause');
  return { resumed, inheritedPause: pause?.window === window && pause.profile !== profile.key };
}

export const profileKey = (context: vscode.ExtensionContext) => context.globalState.get<LocalProfile>('localProfile')!.key;
const selectionKey = (context: vscode.ExtensionContext) => 'selection:' + profileKey(context);

export function writeSelection(context: vscode.ExtensionContext, state: Selection) {
  return context.workspaceState.update(selectionKey(context), { ...state, version: 2 });
}

function decodeSelection(state: SavedSelection | LegacySelection): Selection {
  if ('version' in state && state.version === 2) return state;
  // Before 0.10, empty checks meant all enabled, including in the Undo slot.
  const ids = 'names' in state ? state.names.map(legacyId) : state.ids;
  const previous = 'names' in state ? state.previous?.map(legacyId) : state.previous;
  const selection: Selection = { ids: ids.length ? ids : 'all', paused: state.paused };
  if (previous) selection.previous = previous.length ? previous : 'all';
  if ('showFolders' in state) selection.showFolders = state.showFolders;
  return selection;
}

export function readSelection(context: vscode.ExtensionContext): Selection {
  const state = context.workspaceState.get<SavedSelection | LegacySelection>(selectionKey(context));
  return state ? decodeSelection(state) : { ids: 'all', paused: [] };
}

type LaunchOptions = ReturnType<typeof launchOptions>;
type ReopenRequest = LaunchOptions & { next: SavedSelection; created: number; launched?: boolean };

function project() {
  return vscode.workspace.workspaceFile || vscode.workspace.workspaceFolders?.[0]?.uri;
}

export function launchOptions(context: vscode.ExtensionContext) {
  const target = project();
  if (vscode.env.remoteName || target?.scheme !== 'file' || !vscode.workspace.isTrusted) {
    throw new Error('Open a trusted local folder or saved workspace in desktop VS Code to switch extensions.');
  }
  if (context.extensionMode !== vscode.ExtensionMode.Production) {
    throw new Error('Install the VSIX to switch tools. VS Code keeps the original extension flags in development windows.');
  }
  // The log path identifies this running instance, even with a custom user data directory.
  const log = context.logUri.fsPath;
  const marker = log.lastIndexOf(path.sep + 'logs' + path.sep);
  if (marker < 1) throw new Error('Could not locate the current VS Code instance.');
  return {
    target: target.fsPath,
    userData: log.slice(0, marker),
    extensions: path.dirname(context.extensionPath)
  };
}

// Always use the running installation. Never resolve a workspace's "code" from PATH.
function launcher() {
  if (process.platform === 'win32') return process.execPath;
  if (process.platform === 'darwin') return path.join(vscode.env.appRoot, 'bin', 'code');
  const name = vscode.env.uriScheme === 'vscode-insiders' ? 'code-insiders' : 'code';
  return path.resolve(vscode.env.appRoot, '..', '..', 'bin', name);
}

// Closing the folder ends this extension host. A window-specific key lets its successor find the request.
const requestKey = (context: vscode.ExtensionContext) => 'reopen:' + context.logUri.toString();

export async function reopen(context: vscode.ExtensionContext, options: LaunchOptions, next: Selection, beforeClose?: () => Promise<void>) {
  await fs.access(launcher(), fs.constants.X_OK).catch(() => {
    throw new Error('Cannot run the VS Code launcher for this installation. The workspace will stay open.');
  });
  const key = requestKey(context);
  const request: ReopenRequest = { ...options, next: { ...next, version: 2 }, created: Date.now() };
  await context.globalState.update(key, request);
  // Opening an already-open path just focuses it and ignores --disable-extension.
  try {
    // The CLI connection dies with the host. Acknowledge the pending switch before closing.
    await beforeClose?.();
    await vscode.commands.executeCommand('workbench.action.closeFolder');
  } catch (error) {
    await context.globalState.update(key, undefined);
    throw error;
  }
  // Only a cancelled close leaves this extension host running.
  const cancelledCloseDelayMs = 1_500;
  setTimeout(() => {
    void context.globalState.update(key, undefined).then(undefined, reportError);
  }, cancelledCloseDelayMs);
}

async function recoverProject(target: string, reason = 'The extension switch did not finish.') {
  const approved = await confirm('Reopen the project with its normal settings?', reason + '\n\n' + target, 'Reopen Project');
  if (approved && !project()) {
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(target), { forceReuseWindow: true });
  }
}

async function confirmWindowFocus() {
  if (vscode.window.state.focused) return true;
  const result = await vscode.window.showInformationMessage(withSource('Return to the project to finish switching?'), 'Continue');
  return result === 'Continue' && vscode.window.state.focused;
}

/** The empty window launches the project. The reopened project returns the selection to activate(). */
export async function resume(context: vscode.ExtensionContext) {
  const key = requestKey(context);
  const request = context.globalState.get<ReopenRequest>(key);
  if (!request) return;
  const current = project();
  const requestLifetimeMs = 90_000;
  const expired = () => Date.now() - request.created > requestLifetimeMs;
  if (current || request.launched || expired()) {
    await context.globalState.update(key, undefined);
    if (request.launched && current?.fsPath === request.target && !expired()) return decodeSelection(request.next);
    if (!current) await recoverProject(request.target);
    return;
  }
  try {
    const ids = extensionIds(request.next.paused.map(ext => ext.id), context.extension.id.toLowerCase());
    if (!await confirmWindowFocus()) return context.globalState.update(key, undefined);
    if (expired()) throw new Error('The switch request expired.');
    const args = ['--user-data-dir', request.userData, '--extensions-dir', request.extensions,
      '--reuse-window', ...ids.flatMap(id => ['--disable-extension', id]), request.target];
    // An unanswered Continue prompt must not count as a launched switch.
    await context.globalState.update(key, { ...request, launched: true });
    await promisify(execFile)(launcher(), args);
  } catch (error) {
    await context.globalState.update(key, undefined);
    const reason = `Could not switch extensions. ${error instanceof Error ? error.message : error}`;
    if (project()) reportError(reason);
    else await recoverProject(request.target, reason);
  }
}
