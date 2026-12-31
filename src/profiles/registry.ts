import * as vscode from 'vscode';
import { info, withSource } from '../sidebar/pickers';

export type Profile = {
  id: string; name: string; active: boolean; icon?: string;
  defaultExtensions?: boolean; defaultSettings?: boolean; defaultLayout?: boolean;
};
export type ProfileInfo = { profiles: Profile[]; theme: string; shared?: boolean; layoutSaved: boolean };

const actions = 'workbench.profiles.actions.';
const entry = actions + 'profileEntry.';
const syncStatusMs = 4500;
export const defaultId = '__default__profile__';

export async function readJson(uri: vscode.Uri) {
  return JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'));
}

// Desktop VS Code has no public profile list. Only offer entries with a registered switch
// command. The native picker still works if the local metadata format changes.
export async function profiles(context: vscode.ExtensionContext): Promise<Profile[]> {
  try {
    const registry = await readJson(vscode.Uri.joinPath(context.globalStorageUri, '..', 'storage.json'));
    if (registry.userDataProfiles !== undefined && !Array.isArray(registry.userDataProfiles)) return [];
    const project = vscode.workspace.workspaceFile ?? vscode.workspace.workspaceFolders?.[0]?.uri;
    const active = project && registry.profileAssociations?.workspaces?.[project.toString()];
    const commands = new Set(await vscode.commands.getCommands(true));
    const others = registry.userDataProfiles ?? [];
    const list = [{ location: defaultId, name: 'Default' }, ...others].flatMap((item): Profile[] => {
      const id = item?.location;
      if (typeof id !== 'string' || !/^[\w-]+$/.test(id) || typeof item.name !== 'string' || !commands.has(entry + id)) return [];
      const profile: Profile = { id, name: item.name, active: id === active };
      const flags = item.useDefaultFlags ?? {};
      if (flags.extensions === true) profile.defaultExtensions = true;
      if (flags.settings === true) profile.defaultSettings = true;
      if (flags.globalState === true) profile.defaultLayout = true;
      return [profile];
    });
    return list.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

// The workbench action is a toggle. Never run it if we cannot verify the installed scope.
async function shared(context: vscode.ExtensionContext): Promise<boolean | undefined> {
  if (context.extensionMode !== vscode.ExtensionMode.Production) return;
  try {
    const index = await readJson(vscode.Uri.joinPath(context.extensionUri, '..', 'extensions.json'));
    if (!Array.isArray(index)) return;
    const id = context.extension.id.toLowerCase();
    const installed = index.find(item => item?.identifier?.id?.toLowerCase() === id);
    if (installed && !installed.metadata) return;
    return installed?.metadata?.isApplicationScoped === true;
  } catch {
    return undefined;
  }
}

export async function profileInfo(context: vscode.ExtensionContext): Promise<ProfileInfo> {
  const [list, applied] = await Promise.all([profiles(context), shared(context)]);
  return {
    profiles: list, shared: applied, layoutSaved: !!context.globalState.get('library'),
    theme: vscode.workspace.getConfiguration('workbench').get('colorTheme', '')
  };
}

// Webview messages must never choose an arbitrary command or pass arguments to an import.
const syncActions = ['syncNow', 'configure', 'showSyncedData', 'turnOn', 'manage'] as const;
export type SyncAction = typeof syncActions[number] | 'export' | 'import';

export async function runSyncAction(action: SyncAction) {
  const { commands, window } = vscode;
  if (action === 'export' || action === 'import') return commands.executeCommand('extensionFolders.' + action);
  if (!syncActions.includes(action)) return;
  const command = 'workbench.userDataSync.actions.' + action;
  try {
    if (!(await commands.getCommands(true)).includes(command)) {
      void window.showWarningMessage(withSource('This Settings Sync action is unavailable in this window. You can still export or import folders.'));
      return;
    }
    await commands.executeCommand(command);
    // VS Code accepts a request without reporting whether the account actually synced.
    if (action === 'syncNow') window.setStatusBarMessage('$(sync) ' + withSource('Settings Sync requested. Set up sync first if it’s off.'), syncStatusMs);
  } catch (error) {
    if (!(error instanceof vscode.CancellationError)) {
      void window.showErrorMessage(withSource('Settings Sync · ' + (error instanceof Error ? error.message : error)));
    }
  }
}

export async function applyToAllProfiles(context: vscode.ExtensionContext) {
  const { id, extensionUri } = context.extension;
  const applied = await shared(context);
  if (applied === true) return true;
  const toggle = 'workbench.extensions.action.toggleApplyToAllProfiles';
  if (applied === false && (await vscode.commands.getCommands(true)).includes(toggle)) {
    await vscode.commands.executeCommand(toggle, id, { location: extensionUri });
    if (await shared(context)) return true;
  }
  await vscode.commands.executeCommand('extension.open', id);
  info('In this extension’s gear menu, check “Apply Extension to all Profiles”.');
  return false;
}

export async function switchProfile(context: vscode.ExtensionContext, target?: Profile) {
  if ((await shared(context)) === false) {
    const choice = await vscode.window.showInformationMessage(withSource('Keep this extension available in other profiles?'), {
      modal: true, detail: 'Each profile keeps its own folders. Without this extension in the other profile, the sidebar may disappear.'
    }, 'Use in All Profiles', 'Switch Only');
    if (!choice || (choice === 'Use in All Profiles' && !await applyToAllProfiles(context))) return;
  }
  // Recheck the name as well as the ID in case the profile changed in another window.
  if (target && (await profiles(context)).some(p => p.id === target.id && p.name === target.name)) {
    return vscode.commands.executeCommand(entry + target.id);
  }
  return vscode.commands.executeCommand(actions + 'switchProfile');
}
