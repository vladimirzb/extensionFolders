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
    version: typeof manifest.version === 'string' ? manifest.version : undefined,
    icon: root && manifestIcon(root, manifest.icon),
    languages: Array.isArray(languages) ? unique(strings(languages.map(l => l?.id))) : [],
    dependencies: strings(extensionDependencies).map(value => value.toLowerCase()),
    pack: strings(extensionPack).map(value => value.toLowerCase())
  };
}

export function manageExtensions(context: vscode.ExtensionContext, refresh: () => void) {
  const self = context.extension.id.toLowerCase();
  // Ignore unrelated change events while VS Code still lists an uninstalled extension.
  const removed = new Set<string>();
  context.subscriptions.push(extensions.onDidChange(() => {
    for (const id of removed) if (!extensions.getExtension(id)) removed.delete(id);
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
    const completed = new Set<string>();
    const totalPercent = 100;
    // VS Code may remove pack members together. Skip them if they appear later in this batch.
    function recordChange(id: string) {
      if (completed.has(id)) return;
      completed.add(id);
      if (install) return removed.delete(id);
      if (extensions.getExtension(id)) removed.add(id);
      for (const child of inventory?.get(id)?.pack ?? []) recordChange(child);
    }
    await window.withProgress({ location: vscode.ProgressLocation.Notification, title: withSource(verb + ' extensions'), cancellable: true },
      async (progress, token) => {
        for (const id of extensionIds(ids, self)) {
          if (token.isCancellationRequested) break;
          progress.report({ message: id });
          try {
            const needsChange = install ? removed.has(id) || !extensions.getExtension(id) : !completed.has(id) && !removed.has(id);
            if (needsChange) await commands.executeCommand(command, id);
            recordChange(id);
          } catch (error) {
            failures.push(`${id} — ${error instanceof Error ? error.message : error}`);
            // The next tool may be required by the one that failed to uninstall.
            if (!install) break;
          }
          progress.report({ increment: totalPercent / ids.length });
        }
        if (token.isCancellationRequested) failures.push('Cancelled. Completed changes were kept.');
      });
    if (install) {
      const pending = [...completed].filter(id => !extensions.getExtension(id));
      if (pending.length) failures.push('Enable or reload before continuing · ' + pending.join(', '));
    } else {
      const state = readSelection(context);
      await writeSelection(context, { ...state, paused: state.paused.filter(ext => !completed.has(ext.id)) });
    }
    refresh();
    return failures;
  }

  return { inventory, changeExtensions };
}
