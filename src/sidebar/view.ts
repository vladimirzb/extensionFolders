import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { icons, namedIcon } from '../folders/icons';
import { folderId, type Folder, type Inventory, type Snapshot } from '../folders/library';
import { describe } from '../folders/selection';
import type { FolderGroup } from '../folders/tags';
import { profilePreviews } from '../profiles/preview';
import { profileInfo, runSyncAction, type Profile, type SyncAction } from '../profiles/registry';
import { profileSettings, type SettingsAction } from '../profiles/settings';
import { profileKey } from '../profiles/state';
import type { FolderMessage, GroupChoices, GroupClosed, IconChoices, ProfilesUpdate, SidebarMessage, SidebarRow, SidebarUpdate } from './messages';
import { reportError } from './pickers';
import { assetIcon, extensionIcon, folderIcon, rows } from './rows';

type Edits = {
  move: (items: { extensionId: string; folderId?: string }[], target?: string) => Promise<void>;
  moveFolders: (ids: string[], parent?: string) => Promise<void>;
  setIcon: (id: string, icon?: string, previous?: string) => Promise<void>;
};

function containingFolder(item: SidebarRow) {
  if (item.contextValue === 'folder') return item.id;
  if (item.contextValue === 'member') return item.parent;
}

export function createView(context: vscode.ExtensionContext, snapshot: () => Snapshot, edits: Edits, inheritedPause = false) {
  return new Sidebar(context, snapshot, edits, inheritedPause);
}

class Sidebar implements vscode.WebviewViewProvider {
  private panel?: vscode.WebviewView;
  private readonly roots;
  private readonly status;
  private readonly previews;
  private readonly settings;
  private items = new Map<string, SidebarRow>();
  private current?: Snapshot;
  private review?: { token: string; submit: (names: string[]) => Promise<boolean | void> };
  private profiles: Profile[] = [];
  private previewRequest = 0;
  private settingsVisible = false;
  readonly isVisible = () => !!this.panel?.visible;

  constructor(private readonly context: vscode.ExtensionContext, private readonly snapshot: () => Snapshot,
    private readonly edits: Edits, private readonly inheritedPause: boolean) {
    this.roots = ['webview', 'out/webview'].map(dir => vscode.Uri.joinPath(context.extensionUri, dir));
    this.previews = profilePreviews(context);
    this.settings = profileSettings(context);
    const priority = 101;
    this.status = vscode.window.createStatusBarItem('extensionFolders', vscode.StatusBarAlignment.Right, priority);
    this.status.name = 'Extension Folders';
    this.status.command = 'extensionFolders.switch';
    context.subscriptions.push(this.status, vscode.window.registerWebviewViewProvider('extensionFolders.tree', this),
      vscode.window.onDidChangeActiveColorTheme(() => this.refreshProfiles().catch(reportError)),
      vscode.workspace.onDidChangeConfiguration(() => this.refreshSettings()));
  }

  resolveWebviewView(panel: vscode.WebviewView) {
    this.panel = panel;
    const { webview } = panel;
    webview.options = { enableScripts: true, localResourceRoots: this.roots };
    panel.onDidDispose(() => {
      if (panel !== this.panel) return;
      this.panel = undefined;
      this.settingsVisible = false;
      this.current = undefined;
      this.profiles = [];
      this.review = undefined;
      this.items.clear();
    });
    webview.onDidReceiveMessage((message: SidebarMessage) => this.receive(panel, message).catch(reportError));
    webview.html = sidebarHtml(this.context, webview, this.inheritedPause);
  }

  private async receive(panel: vscode.WebviewView, message: SidebarMessage) {
    if (!message || panel !== this.panel) return;
    if (message.type === 'ready') {
      this.settingsVisible = false;
      this.refresh();
      return this.refreshProfiles();
    }
    if (message.type === 'profiles') {
      this.settingsVisible = message.settings === true;
      if (message.settings === false) return;
      return this.refreshProfiles();
    }
    if (message.type === 'profilePreview') return this.previewProfile(panel, message.id);
    if (message.type === 'settings') return this.settingsAction(panel, message);
    if (message.type === 'sync') return this.sync(panel, message.action);
    if (message.type === 'switchProfile') return this.switchProfile(message.id);
    if (message.type === 'manageProfiles' || message.type === 'createProfile' ||
        message.type === 'duplicateProfile' || message.type === 'shareProfile') {
      return vscode.commands.executeCommand('extensionFolders.' + message.type);
    }
    return this.folderAction(message);
  }

  private async sync(panel: vscode.WebviewView, action: SyncAction) {
    if (!this.settingsVisible || !panel.visible) return;
    await runSyncAction(action);
    if (action === 'import' && panel === this.panel) await this.refreshProfiles();
  }

  private switchProfile(id?: string) {
    const target = this.profiles.find(p => p.id === id);
    if (id !== undefined && !target) return;
    return vscode.commands.executeCommand('extensionFolders.switchProfile', target);
  }

  // Resolve IDs against the last rows we sent. A click can arrive after its folder disappeared.
  private folderAction(message: FolderMessage) {
    switch (message.type) {
      case 'finishProfileSwitch':
        if (this.inheritedPause) return vscode.commands.executeCommand('extensionFolders.switch');
        return;
      case 'create': return vscode.commands.executeCommand('extensionFolders.create');
      case 'organize': return vscode.commands.executeCommand('extensionFolders.organize', { group: !message.uncategorized });
      case 'group': return this.finishGroup(message.token, message.names);
      case 'apply': case 'deleteFolders':
        return this.selectFolders(message.type, message.ids);
      case 'moveFolders': return this.moveFolders(message.sources, message.id);
      case 'open': case 'add': case 'setIcon': case 'move':
        return this.rowAction(message);
    }
  }

  private selectFolders(action: 'apply' | 'deleteFolders', ids: string[]) {
    if (!Array.isArray(ids) || !ids.every(id => this.items.get(id)?.contextValue === 'folder')) return;
    const command = action === 'apply' ? 'switch' : 'deleteFolders';
    return vscode.commands.executeCommand('extensionFolders.' + command, { folderIds: ids });
  }

  private moveFolders(sources: string[], target?: string) {
    if (target !== undefined && this.items.get(target)?.contextValue !== 'folder') return;
    if (Array.isArray(sources) && sources.length && sources.every(id => this.items.get(id)?.contextValue === 'folder')) {
      return this.edits.moveFolders(sources, target);
    }
  }

  private rowAction(message: Extract<FolderMessage, { id: string }>) {
    const item = this.items.get(message.id);
    if (!item) return;
    switch (message.type) {
      case 'setIcon':
        if (item.contextValue === 'folder') return this.edits.setIcon(item.id, message.icon, message.previous);
        return;
      case 'open':
        if (item.contextValue === 'preset') return vscode.commands.executeCommand('extensionFolders.switch', { folderIds: item.folderIds });
        if ('extensionId' in item) return vscode.commands.executeCommand('extension.open', item.extensionId);
        return;
      case 'add':
        if (item.contextValue === 'folder') return vscode.commands.executeCommand('extensionFolders.add', { folderId: item.id });
        return;
      case 'move': {
        if (item.contextValue === 'preset' || !Array.isArray(message.sources)) return;
        const sources = message.sources.map(id => this.items.get(id));
        if (sources.length && sources.every(source => source !== undefined && 'extensionId' in source)) {
          return this.edits.move(sources.map(s => ({ extensionId: s.extensionId, folderId: containingFolder(s) })), containingFolder(item));
        }
      }
    }
  }

  private async finishGroup(token: string, names?: string[]) {
    if (!this.review || this.review.token !== token) return;
    if (names === undefined) {
      this.review = undefined;
      return;
    }
    if (!Array.isArray(names) || !await this.review.submit(names) || this.review?.token !== token) return;
    this.review = undefined;
    await this.panel?.webview.postMessage({ type: 'groupClosed', token } satisfies GroupClosed);
  }

  private get active() {
    return this.profiles.find(p => p.active);
  }

  private refreshSettings() {
    if (this.settingsVisible && this.panel?.visible) {
      this.panel.webview.postMessage(this.settings.read()).then(undefined, reportError);
    }
  }

  private async settingsAction(panel: vscode.WebviewView, message: SettingsAction) {
    if (!this.settingsVisible || !panel.visible) return;
    await this.settings.handle(message);
    if (panel === this.panel && (message.action === 'pin' || message.action === 'pick')) this.refreshSettings();
  }

  readonly refreshProfiles = async () => {
    const panel = this.panel;
    if (!panel?.visible) return;
    const info = await profileInfo(this.context);
    if (panel !== this.panel) return;
    this.previewRequest++;
    this.profiles = info.profiles;
    if (this.current) void this.previews.remember(this.active, this.current.saved.folders);
    const tools = this.current ? [...this.current.installed.values()] : [];
    for (const profile of this.profiles) {
      const asset = icons.get(namedIcon(profile.name) ?? '');
      const tool = tools.find(t => t.icon && t.label === profile.name);
      const logo = tool && extensionIcon(tool);
      if (logo) profile.icon = panel.webview.asWebviewUri(logo).toString();
      else if (asset) profile.icon = panel.webview.asWebviewUri(assetIcon(this.context, asset.file)).toString();
    }
    await panel.webview.postMessage({ type: 'profiles', ...info } satisfies ProfilesUpdate);
    this.refreshSettings();
  };

  private async previewProfile(panel: vscode.WebviewView, id: string) {
    const target = this.profiles.find(p => !p.active && p.id === id);
    if (!target || !this.settingsVisible || !panel.visible) return;
    const request = ++this.previewRequest;
    const result = await this.previews.read(target, this.active, this.current?.installed);
    if (request !== this.previewRequest || panel !== this.panel || !this.settingsVisible) return;
    // Local PNGs are already inline. Resolve the remaining named icons from our bundle.
    const { summary } = result;
    for (const item of summary ? [...summary.groups, ...summary.extensions] : []) {
      const asset = icons.get(item.icon ?? '');
      if (asset) item.icon = panel.webview.asWebviewUri(assetIcon(this.context, asset.file)).toString();
    }
    await panel.webview.postMessage(result);
  }

  readonly refresh = (resetSelection = false, expand?: string) => {
    const state = this.snapshot();
    if (this.inheritedPause) {
      this.status.text = '$(refresh) Finish profile switch';
      this.status.tooltip = 'Reopen to load the full extension list for this profile';
      this.status.show();
      return state;
    }
    const { library, names, stale } = state;
    const name = describe(library, names);
    const label = library.folders.length ? name : 'Extension Folders';
    const maxLabelLength = 32;
    const shortLabel = label.length > maxLabelLength ? label.slice(0, maxLabelLength - 1) + '…' : label;
    this.status.text = (stale ? '$(refresh) Reapply · ' : '$(folder-opened) ') + shortLabel + ' $(chevron-down)';
    this.status.tooltip = (stale ? 'Reapply changes to ' : 'Switch extension folders · ') + name;
    this.status.show();
    // The status bar also works when the sidebar is closed. React requests fresh rows when it loads.
    if (!this.panel?.visible) return state;
    this.current = state;
    void this.previews.remember(this.active, state.saved.folders);
    const { webview } = this.panel;
    webview.options = { enableScripts: true, localResourceRoots: [...this.roots, ...state.iconRoots] };
    const list = rows(this.context, state, webview);
    this.items = new Map(list.map(item => [item.id, item]));
    webview.postMessage({ rows: list, stale, resetSelection, expand } satisfies SidebarUpdate).then(undefined, reportError);
    return state;
  };

  readonly showIcons = (folder: Folder, installed: Inventory) => {
    if (!this.panel?.visible) return;
    const { webview } = this.panel;
    const automatic = folderIcon(this.context, { ...folder, icon: undefined }, installed);
    webview.postMessage({
      type: 'icons', id: folderId(folder), label: folder.name, current: folder.icon,
      automatic: automatic instanceof vscode.ThemeIcon ? undefined : webview.asWebviewUri(automatic).toString(),
      icons: [...icons].map(([name, { file, aliases }]) => ({
        name, aliases, src: webview.asWebviewUri(assetIcon(this.context, file)).toString()
      }))
    } satisfies IconChoices).then(undefined, reportError);
  };

  readonly showGroup = (groups: FolderGroup[], submit: (names: string[]) => Promise<boolean | void>) => {
    if (!this.panel?.visible) return false;
    const { webview } = this.panel;
    const tokenBytes = 12;
    const token = randomBytes(tokenBytes).toString('hex');
    this.review = { token, submit };
    webview.postMessage({
      type: 'group', token,
      groups: groups.map(({ name, children }) => ({
        name, children: children.map(f => {
          const asset = f.renameTo && !f.icon && icons.get(f.renameTo);
          const icon = asset ? webview.asWebviewUri(assetIcon(this.context, asset.file)).toString() : this.items.get(folderId(f))?.icon;
          return { ...f, icon: icon ?? 'folder' };
        })
      }))
    } satisfies GroupChoices).then(undefined, reportError);
    return true;
  };
}

function sidebarHtml(context: vscode.ExtensionContext, webview: vscode.Webview, inheritedPause: boolean) {
  const asset = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, file));
  const nonceBytes = 16;
  const nonce = randomBytes(nonceBytes).toString('hex');
  return `<!doctype html>
    <html lang="en"><head>
      <meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: blob:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'">
      <link rel="stylesheet" href="${asset('webview/sidebar.css')}">
    </head>
    <body data-vscode-context='{"webviewSection":"background","preventDefaultContextMenuItems":true}'>
      <div id="root" data-pending="${inheritedPause}" data-profile="${encodeURIComponent(profileKey(context))}"></div>
      <script nonce="${nonce}" src="${asset('out/webview/sidebar.bundle.js')}"></script>
    </body></html>`;
}
