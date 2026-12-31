import * as vscode from 'vscode';
import * as path from 'node:path';
import { unique, extensionIds, type InstalledExtension, type Inventory } from '../folders/library';
import { withSource } from '../sidebar/pickers';
import { readSelection, writeSelection } from './window';

const { window, commands, extensions } = vscode;

function strings(values: unknown): string[] {
  return Array.isArray(values) ? values.filter(v => typeof v === 'string' && v.trim()).map(v => v.trim()) : [];
}

function manifestIcon(root: vscode.Uri, icon: unknown) {
  if (typeof icon !== 'string' || !icon) return null;
  const file = icon.replaceAll('\\', '/');
  if (file.startsWith('/') || file.includes(':') || file.split('/').includes('..')) return null;
  return { root: root.toString(), path: file };
}

// Use the same metadata for installed extensions and read-only previews of other profiles.
export function fromManifest(id: string, manifest: vscode.Extension<unknown>['packageJSON'], root?: vscode.Uri): InstalledExtension {
  const { displayName, keywords, categories, contributes, extensionDependencies, extensionPack } = manifest;
  const languages = contributes?.languages;
  const contributesTheme = (key: string) => Array.isArray(contributes?.[key]) && contributes[key].length > 0;
  let theme: InstalledExtension['theme'];
  if (contributesTheme('themes')) theme = 'Color Themes';
  else if (contributesTheme('iconThemes')) theme = 'Icon Themes';
  else if (contributesTheme('productIconThemes')) theme = 'Product Icons';
  return {
    id, label: typeof displayName === 'string' && displayName || id, keywords, categories: strings(categories), theme,
    icon: root && manifestIcon(root, manifest.icon),
    languages: Array.isArray(languages) ? unique(strings(languages.map(l => l?.id))) : [],
    dependencies: strings(extensionDependencies).map(value => value.toLowerCase()),
    pack: strings(extensionPack).map(value => value.toLowerCase())
  };
}

export function manageExtensions(context: vscode.ExtensionContext, refresh: () => void) {
  const self = context.extension.id.toLowerCase();
  // VS Code can still list a removed extension until reload. A reinstall makes it visible again.
  const removed = new Set<string>();
  context.subscriptions.push(extensions.onDidChange(() => {
    for (const id of removed) if (extensions.getExtension(id)) removed.delete(id);
  }));

  function inventory(state = readSelection(context)) {
    // VS Code exposes each extension's package.json here, so matching works offline.
    const installed: Inventory = new Map();
    const iconRoots: vscode.Uri[] = [];
    for (const ext of extensions.all) {
      const id = ext.id.toLowerCase();
      if (removed.has(id) || id === self || id.startsWith('vscode.') || ext.extensionPath.startsWith(vscode.env.appRoot + path.sep)) continue;
      const tool = fromManifest(id, ext.packageJSON, ext.extensionUri);
      if (tool.icon) iconRoots.push(ext.extensionUri);
      installed.set(id, tool);
    }
    const paused: string[] = [];
    // Extensions paused with the CLI disappear from vscode.extensions.all.
    for (const ext of state.paused) {
      if (!installed.has(ext.id) && !removed.has(ext.id)) {
        installed.set(ext.id, ext);
        if (ext.icon) iconRoots.push(vscode.Uri.parse(ext.icon.root));
        paused.push(ext.id);
      }
    }
    return { installed, paused, iconRoots };
  }

  async function changeExtensions(ids: string[], verb: 'Install' | 'Uninstall', inventory?: Inventory) {
    const install = verb === 'Install';
    const command = install ? 'workbench.extensions.installExtension' : 'workbench.extensions.uninstallExtension';
    const failures: string[] = [];
    const totalPercent = 100;
    // VS Code may remove pack members together. Skip them if they appear later in this batch.
    function recordRemoval(id: string) {
      if (removed.has(id)) return;
      removed.add(id);
      for (const child of inventory?.get(id)?.pack ?? []) recordRemoval(child);
    }
    await window.withProgress({ location: vscode.ProgressLocation.Notification, title: withSource(verb + ' extensions'), cancellable: true },
      async (progress, token) => {
        for (const id of extensionIds(ids, self)) {
          if (token.isCancellationRequested) break;
          progress.report({ message: id });
          try {
            const needsChange = install ? removed.has(id) || !extensions.getExtension(id) : !removed.has(id);
            if (needsChange) await commands.executeCommand(command, id);
            if (install) removed.delete(id);
            else recordRemoval(id);
          } catch (error) {
            failures.push(`${id} — ${error instanceof Error ? error.message : error}`);
            // The next tool may be required by the one that failed to uninstall.
            if (!install) break;
          }
          progress.report({ increment: totalPercent / ids.length });
        }
        if (token.isCancellationRequested) failures.push('Cancelled. Completed changes were kept.');
      });
    if (!install) {
      const state = readSelection(context);
      await writeSelection(context, { ...state, paused: state.paused.filter(ext => !removed.has(ext.id)) });
    }
    refresh();
    if (failures.length) throw new Error(failures.join('\n'));
  }

  return { inventory, changeExtensions };
}
