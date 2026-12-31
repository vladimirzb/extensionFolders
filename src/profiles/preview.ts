import * as vscode from 'vscode';
import { namedIcon } from '../folders/icons';
import {
  availableLibrary, indexFolders, mergeLibrary, title, uncategorized, validExtensionId,
  type Folder, type InstalledExtension, type Inventory, type Library
} from '../folders/library';
import { automaticIcon, folderTool, libraryFromTags } from '../folders/tags';
import { fromManifest } from '../workspace/extensions';
import { readSelection, writeSelection } from '../workspace/window';
import { defaultId, profiles, readJson, type Profile } from './registry';

type Tool = { id: string; label: string; icon?: string };
export type ProfilePreview = {
  type: 'profilePreview'; id: string; current?: Tool[];
  summary?: {
    extensions: Tool[]; groups: { name: string; icon: string; ids: string[] }[];
    folderCount?: number; automatic: boolean; theme?: string; fontSize?: number; tabSize?: number | string;
  };
};

const empty: Library = { version: 1, folders: [], presets: [], pinned: [] };
const join = vscode.Uri.joinPath;

function missing(error: unknown) {
  return (error as vscode.FileSystemError)?.code === 'FileNotFound';
}

async function settings(dir: vscode.Uri) {
  try {
    // VS Code accepts JSON with comments and trailing commas. Leave quoted strings intact.
    const text = Buffer.from(await vscode.workspace.fs.readFile(join(dir, 'settings.json'))).toString('utf8').replace(/^\uFEFF/, '');
    const json = text.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, s => s.startsWith('/') ? ' ' : s)
      .replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, s => s === ',' ? '' : s);
    const values = JSON.parse(json);
    if (!values || typeof values !== 'object' || Array.isArray(values)) return {};
    return settingValues(values);
  } catch (error) {
    return missing(error) ? settingValues({}) : {};
  }
}

// Only these three scalar values may leave the host. Ignore workspace overrides.
function settingValues(values: Record<string, unknown>) {
  const config = vscode.workspace.getConfiguration();
  const shared = config.get<string[]>('workbench.settings.applyToAllProfiles');
  function value(key: string) {
    const info = config.inspect(key);
    return (Array.isArray(shared) && shared.includes(key) ? info?.globalValue : values[key]) ?? info?.defaultValue;
  }
  const theme = value('workbench.colorTheme'), font = value('editor.fontSize'), tab = value('editor.tabSize');
  return {
    theme: typeof theme === 'string' ? theme : undefined,
    fontSize: typeof font === 'number' ? font : undefined,
    tabSize: typeof tab === 'number' || tab === 'auto' ? tab : undefined
  };
}

type Entry = { identifier: { id: string }; relativeLocation?: string; version?: string; metadata?: { isApplicationScoped?: boolean } };

async function index(dir: vscode.Uri, optional = false): Promise<Entry[]> {
  try {
    const entries = await readJson(join(dir, 'extensions.json'));
    if (!Array.isArray(entries) || entries.some(e => !validExtensionId(e?.identifier?.id))) throw new Error('Invalid extension index');
    return entries;
  } catch (error) {
    if (optional && missing(error)) return [];
    throw error;
  }
}

// Application-scoped extensions are recorded in Default even when another profile is active.
export async function uninstallScope(context: vscode.ExtensionContext, ids: string[]) {
  try {
    const defaults = await index(join(context.extensionUri, '..'));
    const shared = new Set(defaults.filter(e => e.metadata?.isApplicationScoped === true).map(e => e.identifier.id.toLowerCase()));
    const all = ids.filter(id => shared.has(id));
    const local = ids.filter(id => !shared.has(id));
    return [
      all.length && 'Remove from ALL VS Code profiles\n' + all.join('\n'),
      local.length && 'Remove from this profile and any profiles using the same extension list\n' + local.join('\n')
    ].filter(Boolean).join('\n\n');
  } catch {
    return 'Could not verify profile scope. These extensions may be removed from ALL VS Code profiles.\n' + ids.join('\n');
  }
}

async function entries(profile: Profile | undefined, user: vscode.Uri, defaults: Entry[], self: string) {
  const shared = (e: Entry) => e.metadata?.isApplicationScoped === true;
  const list = !profile || profile.id === defaultId || profile.defaultExtensions ? defaults :
    [...(await index(join(user, 'profiles', profile.id), !profile.active)).filter(e => !shared(e)), ...defaults.filter(shared)];
  const unique = new Map<string, Entry>();
  for (const entry of list) {
    const id = entry.identifier.id.toLowerCase();
    if (id !== self && !id.startsWith('vscode.')) unique.set(id, entry);
  }
  return unique;
}

async function manifest(root: vscode.Uri, id: string, { relativeLocation: location, version }: Entry) {
  // Index entries may contain absolute paths. Read only direct children of the installation directory.
  if (typeof location === 'string' && /^[\w.+-]+$/.test(location) && location.toLowerCase().startsWith(id + '-')) {
    const dir = join(root, location);
    try {
      const pkg = await readJson(join(dir, 'package.json'));
      if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return;
      pkg.version ??= version;
      if (version && pkg.version !== version) return;
      if (typeof pkg.displayName === 'string' && /^%[^%]+%$/.test(pkg.displayName)) {
        const labels = await readJson(join(dir, 'package.nls.json')).catch(() => ({}));
        pkg.displayName = labels?.[pkg.displayName.slice(1, -1)];
      }
      return fromManifest(id, pkg, dir);
    } catch { /* An update can remove the manifest between reading the index and opening it. */ }
  }
}

export async function refreshPausedExtensions(context: vscode.ExtensionContext) {
  if (context.extensionMode !== vscode.ExtensionMode.Production) return;
  const state = readSelection(context);
  if (!state.paused.length) return;
  const root = join(context.extensionUri, '..');
  const user = join(context.globalStorageUri, '..', '..');
  try {
    const active = (await profiles(context)).find(p => p.active);
    const tools = await entries(active, user, await index(root), context.extension.id.toLowerCase());
    // Only a known active profile can confirm that a paused tool was uninstalled elsewhere.
    const remaining = active ? state.paused.filter(tool => tools.has(tool.id)) : state.paused;
    const paused = await Promise.all(remaining.map(async tool => {
      const entry = tools.get(tool.id);
      if (typeof entry?.relativeLocation !== 'string') return tool;
      if (tool.icon !== undefined && tool.version === entry.version &&
          (!tool.icon || tool.icon.root === join(root, entry.relativeLocation).toString())) return tool;
      return await manifest(root, tool.id, entry) ?? tool;
    }));
    if (paused.length !== state.paused.length || paused.some((tool, i) => tool !== state.paused[i])) {
      await writeSelection(context, { ...state, paused });
    }
  } catch { /* A missing index must not prevent the extension from starting. */ }
}

// Changing webview resource roots reloads the sidebar. Inline small local PNGs for other profiles.
const maxLogoBytes = 131_072;
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
async function previewLogo({ icon }: InstalledExtension) {
  if (!icon || !/\.png$/i.test(icon.path)) return;
  try {
    const uri = join(vscode.Uri.parse(icon.root), icon.path);
    const stat = await vscode.workspace.fs.stat(uri);
    if (stat.type !== vscode.FileType.File || stat.size > maxLogoBytes) return;
    const bytes = Buffer.from(await vscode.workspace.fs.readFile(uri));
    if (bytes.length <= maxLogoBytes && bytes.subarray(0, pngSignature.length).equals(pngSignature)) {
      return 'data:image/png;base64,' + bytes.toString('base64');
    }
  } catch { /* Missing or unreadable icons use the built-in artwork. */ }
}

async function previewTools(root: vscode.Uri, tools: Map<string, Entry>) {
  const logos = new Map<string, string>();
  const items = await Promise.all([...tools].map(async ([id, entry]) => {
    const tool = await manifest(root, id, entry) ?? fromManifest(id, {});
    const logo = await previewLogo(tool);
    if (logo) logos.set(id, logo);
    return [id, tool] as const;
  }));
  return { installed: new Map(items), logos };
}

function groups(library: Library, installed: Inventory, logos: Map<string, string>) {
  const paths = new Map<string, string>();
  const folders = indexFolders(library.folders);
  const result = folders.tree().flatMap(folder => {
    const name = folder.parent ? paths.get(folder.parent) + ' › ' + folder.name : folder.name;
    paths.set(folder.name, name);
    const ids = folder.extensions;
    if (!ids.length && folders.children.has(folder.name)) return [];
    const tool = folderTool(folder, installed);
    const logo = tool && logos.get(tool.id);
    return [{ name, ids, icon: folder.icon ?? logo ?? automaticIcon(folder, installed) ?? 'folder' }];
  });
  const remaining = uncategorized(library, installed);
  if (remaining.length) result.push({ name: 'Uncategorized', ids: remaining, icon: 'extensions' });
  return result;
}

export function profilePreviews(context: vscode.ExtensionContext) {
  const self = context.extension.id.toLowerCase();
  const user = join(context.globalStorageUri, '..', '..');
  const root = join(context.extensionUri, '..');
  const layout = (p: Profile) => join(context.globalStorageUri, 'folders-' + (p.defaultLayout ? defaultId : p.id) + '.json');
  const cache = new Map<string, { key: string; inventory: ReturnType<typeof previewTools> }>();
  let previous = '';
  let writing = Promise.resolve();

  // globalState is private to the active profile. Keep a local copy of just its folder layout.
  function remember(active: Profile | undefined, folders: Folder[]) {
    if (!active || !/^[\w-]+$/.test(active.id)) return;
    const json = JSON.stringify({ ...empty, folders });
    const key = active.id + json;
    if (previous === key) return writing;
    previous = key;
    writing = writing.then(async () => {
      await vscode.workspace.fs.createDirectory(context.globalStorageUri);
      await vscode.workspace.fs.writeFile(layout(active), Buffer.from(json));
    }).catch(() => { previous = ''; });
    return writing;
  }

  async function read(target: Profile, active?: Profile, activeTools?: Inventory): Promise<ProfilePreview> {
    const message: ProfilePreview = { type: 'profilePreview', id: target.id };
    if (target.active || !/^[\w-]+$/.test(target.id) || context.extensionMode !== vscode.ExtensionMode.Production) return message;
    try {
      const defaults = await index(root);
      const [tools, current, values, saved] = await Promise.all([
        entries(target, user, defaults, self),
        active && entries(active, user, defaults, self).catch(() => undefined),
        settings(target.id === defaultId || target.defaultSettings ? user : join(user, 'profiles', target.id)),
        readJson(layout(target)).then(data => mergeLibrary(empty, data, self)).catch(() => undefined)
      ]);
      // Recheck the small indexes on expansion. Reuse the manifests until a version or membership changes.
      const key = JSON.stringify([...tools].map(([id, e]) => [id, e.version, e.relativeLocation]));
      let cached = cache.get(target.id);
      if (cached?.key !== key) {
        cached = { key, inventory: previewTools(root, tools) };
        cache.set(target.id, cached);
      }
      const { installed, logos } = await cached.inventory;
      const library = saved ? availableLibrary(installed, saved) :
        libraryFromTags(empty, installed, await vscode.languages.getLanguages()) ?? empty;
      const extensions = [...installed].map(([id, ext]) => ({
        id, label: title(id, installed), icon: logos.get(id) ?? namedIcon(ext.label) ?? namedIcon(id.slice(id.indexOf('.') + 1))
      }));
      if (current) message.current = [...current.keys()].map(id => ({ id, label: title(id, activeTools ?? installed) }));
      message.summary = { extensions, groups: groups(library, installed, logos), automatic: !saved, folderCount: saved?.folders.length, ...values };
    } catch { /* Leave the native switch available if VS Code changes its local storage format. */ }
    return message;
  }
  return { read, remember };
}
