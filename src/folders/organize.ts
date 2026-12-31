import * as vscode from 'vscode';
import { isDeepStrictEqual } from 'node:util';
import { updateProfile } from '../profiles/state';
import { confirm, info, reportError, withSource } from '../sidebar/pickers';
import type { createView } from '../sidebar/view';
import { indexFolders, mergeLibrary, title, uncategorized, unique, type Folder, type Snapshot } from './library';
import type { FolderStore } from './storage';
import { groupFolders, libraryFromTags, suggestedFolders, suggestedGroups, suggestedParent, suggestionKey } from './tags';

const { window } = vscode;
const previewLimit = 20;

export function createOrganizer(
  context: vscode.ExtensionContext, store: FolderStore, view: ReturnType<typeof createView>,
  run: <T>(action: () => T | Promise<T>, busyMessage?: string) => Promise<T | void>
) {
  const self = context.extension.id.toLowerCase();
  const { inventory, preferences, snapshot, checkLibrary, save } = store;

  async function suggestNew(state: Snapshot, assigning: string[]) {
    const added = await newlyInstalled(context, state, assigning);
    if (added?.length) await organizeUncategorized(state, added);
  }

  function reviewGroup({ saved, installed }: Snapshot) {
    const groups = suggestedGroups(saved, preferences(), installed);
    if (!groups.length) return false;
    return view.showGroup(groups, names => run(async () => {
      const choices = preferences();
      const current = snapshot();
      if (!isDeepStrictEqual(groups, suggestedGroups(current.saved, choices, current.installed))) {
        view.refresh();
        info('The suggested folders changed. Click Organize to review them again.');
        return true;
      }
      const next = structuredClone(saved);
      groupFolders(next, groups, names);
      if (isDeepStrictEqual(next, saved)) checkLibrary(saved);
      else await save(saved, next);
      const changed = groups.flatMap(group => group.children).filter(c => names.includes(c.name) !== c.picked);
      if (changed.length) await updateProfile(context, () => ({
        suggestionChoices: { ...preferences(), ...Object.fromEntries(changed.map(c => [c.key, !c.picked])) }
      }));
      return true;
    }, 'Finish the current action, then try grouping again. Your choices are still selected.'));
  }

  async function organizeUncategorized(state: Snapshot, added?: string[]) {
    const { installed, saved } = state;
    const choices = await suggestionChoices(state, store, added);
    if (!choices.length) return;
    const single = added && choices.length === 1;
    async function applySuggestions() {
      const selected = single ? choices : await window.showQuickPick(choices, {
        canPickMany: true, matchOnDescription: true, title: withSource('Organize Uncategorized'),
        placeHolder: 'Uncheck suggestions to skip them. Existing assignments stay in place.'
      });
      if (!selected) return;
      const current = inventory().installed;
      if (choices.some(({ id }) => !isDeepStrictEqual(installed.get(id), current.get(id)))) {
        return info('An extension changed. Run Organize Uncategorized again.');
      }
      const folders = selected.map(({ id, name, parent }) => ({ name, parent, extensions: [id] }));
      if (folders.length) await save(saved, mergeLibrary(saved, { version: 1, folders, presets: [] }, self));
      else checkLibrary(saved);
      await updateProfile(context, () => {
        const decisions = preferences();
        for (const { key } of choices) {
          if (selected.some(item => item.key === key)) delete decisions[key];
          else decisions[key] = false;
        }
        return { suggestionChoices: decisions };
      });
      if (!added && folders.length && view.isVisible()) reviewGroup(snapshot());
    }
    if (!added) return applySuggestions();
    const message = single ? `Add ${choices[0].label} to ${choices[0].destination}?`
      : `Found destinations for ${choices.length} new extensions.`;
    // Keep activation independent of how long the notification stays open.
    window.showInformationMessage(withSource(message), single ? 'Add' : 'Review…').then(choice => {
      if (!choice) return;
      return run(applySuggestions, 'Finish the current action, then click Organize to review these suggestions.');
    }, reportError);
  }

  function organize(item?: { group?: boolean }) {
    const state = snapshot();
    if (item?.group && reviewGroup(state)) return;
    return organizeUncategorized(state);
  }

  return { suggestNew, organize, autoCreate: () => autoCreate(store) };
}

// VS Code also fires on updates and enablement changes. Seed quietly and remember IDs locally.
async function newlyInstalled(context: vscode.ExtensionContext, state: Snapshot, assigning: string[]) {
  const seen = () => context.globalState.get<string[]>('seenExtensions');
  const before = seen();
  const known = new Set(before);
  const added = [...state.installed.keys()].filter(id => !known.has(id));
  if (before && !added.length) return;
  await updateProfile(context, () => ({ seenExtensions: unique([...(seen() ?? []), ...added]) }));
  if (before) return added.filter(id => !assigning.includes(id));
}

// Match against all tools so even a single new install can use clues from existing folders.
async function suggestionChoices({ installed, saved, library }: Snapshot, store: FolderStore, added?: string[]) {
  const matches = suggestedFolders(installed, await vscode.languages.getLanguages(), saved);
  const prefs = store.preferences();
  const candidates = [...matches].filter(([id]) => !added || added.includes(id)).map(([id, name]) => {
    const parent = suggestedParent(library, name, prefs);
    const destination = parent ? parent + ' › ' + name : name;
    const description = '→ ' + destination + (saved.folders.some(f => f.name === name) ? '' : ' (new)');
    return { id, name, parent, destination, description, key: suggestionKey(id, name), label: title(id, installed), picked: true };
  }).sort((a, b) => a.destination.localeCompare(b.destination) || a.label.localeCompare(b.label));
  if (!candidates.length) {
    if (!added) info('No folder suggestions for Uncategorized.');
    return [];
  }
  const choices = candidates.filter(item => prefs[item.key] !== false);
  if (choices.length) return choices;
  if (added || !await window.showInformationMessage(withSource('Only skipped suggestions remain.'), 'Review skipped')) return [];
  return candidates.map(item => ({ ...item, picked: false }));
}

// Auto-create needs a separate confirmation because it replaces the entire folder layout.
async function autoCreate({ snapshot, preferences, inventory, save }: FolderStore) {
  const { installed, saved } = snapshot();
  const prefs = preferences();
  const next = libraryFromTags(saved, installed, await vscode.languages.getLanguages(), prefs);
  if (!next) return info('No usable extension tags found. Your folders are unchanged.');

  const lost = saved.presets.length - next.presets.length;
  const index = indexFolders(next.folders);
  const label = (f: Folder) => `${f.name} (${index.count(f)})`;
  const groups: string[] = [];
  const preview: string[] = [];
  for (const folder of index.children.get(undefined) ?? []) {
    const children = index.children.get(folder.name);
    if (children) groups.push(label(folder) + ' › ' + children.map(label).join(' · '));
    else preview.push(label(folder));
  }
  const unassigned = uncategorized(next, installed).length;
  const detail = [
    'This will delete every existing extension folder in this VS Code profile and check all new folders.' +
      (lost ? ` It will also delete ${lost} incompatible ${lost === 1 ? 'preset' : 'presets'}.` : ''),
    'Your files and installed extensions will stay unchanged.',
    [`New folders (${next.folders.length})`, ...groups, preview.slice(0, previewLimit).join(' · ')].filter(Boolean).join('\n') +
      (preview.length > previewLimit ? `\nand ${preview.length - previewLimit} more` : ''),
    `Uncategorized (${unassigned})`
  ].join('\n\n');
  if (!await confirm('Replace all folders using tags?', detail, 'Replace All Folders')) return;
  if (!isDeepStrictEqual(installed, inventory().installed) || !isDeepStrictEqual(prefs, preferences())) {
    return info('Extensions or suggestions changed during the preview. Nothing was replaced. Run Auto-create again.');
  }
  await save(saved, next, undefined, true);
  info(`Created ${next.folders.length} ${next.folders.length === 1 ? 'folder' : 'folders'} from extension tags.`);
}
