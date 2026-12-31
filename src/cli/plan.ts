import type { parseCli } from './args';
import { extensionIds, folderId, indexFolders, nameError, same, uncategorized, type Library, type Snapshot } from '../folders/library';
import { extensionsToPause, normalizeChecks, previousNames, selectedIds, selectedNames, undoNames, type FolderSelection } from '../folders/selection';
import type { Reply } from './connection';

type Change =
  | { kind: 'create'; name: string; parent?: string }
  | { kind: 'extensions'; missing: string[]; add: string[]; target?: string }
  | { kind: 'switch'; ids: string[]; undo: boolean };

type Options = ReturnType<typeof parseCli>;
type Context = { self: string; previous?: FolderSelection };
type Plan = Reply & { change?: Change };
const join = (items: string[]) => items.join(', ') || 'none';

function findFolder(library: Library, name: string) {
  const match = library.folders.find(f => f.name.toLowerCase() === name.toLowerCase());
  if (!match) throw new Error(`Unknown folder “${name}”. Run ef list.`);
  return match;
}

function report(command: 'status' | 'list', state: Snapshot, canUndo: boolean, json: boolean): Reply {
  const { library, names, paused, stale } = state;
  const status = { selected: names, paused, stale, canUndo };
  const summary = json ? [] : [`Checked: ${join(names)}`, `Paused: ${join(paused)}`];
  if (!json && stale) summary.push('The applied selection is out of date. Review it before switching.');
  if (command === 'status') return { text: summary.join('\n'), data: status };

  const index = indexFolders(library.folders, state.order);
  const folders = index.tree().map(({ name, parent, extensions }) => ({ name, parent, extensions }));
  const data = { ...status, folders, uncategorized: uncategorized(library, state.installed), presets: library.presets };
  if (json) return { text: '', data };

  const maxIndent = 24;
  const levels = new Map<string, number>();
  const selected = new Set(names);
  const lines: string[] = [];
  for (const folder of folders) {
    const { name, parent, extensions } = folder;
    const level = parent ? Math.min(maxIndent, levels.get(parent)! + 1) : 0;
    levels.set(name, level);
    const indent = '  '.repeat(level);
    lines.push(`${indent}[${selected.has(name) ? 'x' : ' '}] ${name} (${index.count(folder)})`);
    if (extensions.length) lines.push(indent + '    ' + join(extensions));
  }
  if (data.uncategorized.length) lines.push('Uncategorized: ' + join(data.uncategorized));
  for (const preset of library.presets) lines.push(`Preset · ${preset.name}: ${join(preset.folders)}`);
  return { text: [...lines, ...summary].join('\n'), data };
}

function planExtensions({ command, folder, args, dryRun }: Options, { library, installed }: Snapshot, self: string): Plan {
  const target = folder ? findFolder(library, folder) : undefined;
  const ids = extensionIds(args, self);
  const missing = ids.filter(id => !installed.has(id));
  if (command === 'add' && missing.length) throw new Error('Install or enable these extensions first: ' + join(missing));
  const add = target ? ids.filter(id => !target.extensions.includes(id)) : [];
  const lines = [];
  if (missing.length) lines.push((dryRun ? 'Install: ' : 'Installed: ') + join(missing));
  if (target && add.length) lines.push(`${dryRun ? 'Add' : 'Added'} to ${target.name}: ${join(add)}`);
  return {
    text: lines.join('\n') || 'No changes needed.', data: { folder: target?.name, install: missing, add },
    change: { kind: 'extensions', missing, add, target: target && folderId(target) }
  };
}

function checkedFolders({ command, args }: Options, { library, names, order }: Snapshot, previous?: FolderSelection) {
  if (command === 'undo') {
    if (!previous) throw new Error('No switch to undo in this workspace.');
    return previousNames(library, previous);
  }
  if (command === 'restore') return selectedNames(library, 'all');
  if (command !== 'activate' && command !== 'enable') throw new Error('Run ef --help for usage.');

  const index = indexFolders(library.folders, order);
  const checked = new Set(command === 'enable' ? names : []);
  // Preserve a preset’s individual exclusions. Explicit folders include their descendants.
  for (const name of args) {
    const preset = library.presets.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (preset) for (const member of preset.folders) checked.add(member);
    else for (const folder of index.tree(findFolder(library, name).name)) checked.add(folder.name);
  }
  return normalizeChecks(library, [...checked]);
}

function plan(options: Options, state: Snapshot, { self, previous }: Context): Plan {
  const { command, args, parent, dryRun } = options;
  const { library, installed, paused } = state;
  if (command === 'status' || command === 'list') return report(command, state, !!undoNames(library, previous), options.json);
  if (command === 'add' || command === 'install') return planExtensions(options, state, self);
  if (command === 'create') {
    const name = args[0].trim();
    const error = nameError(name, library);
    if (error) throw new Error(error);
    const group = parent && findFolder(library, parent).name;
    const text = `${dryRun ? 'Create' : 'Created'} ${group ? group + ' / ' : ''}${name}`;
    return { text, data: { name, parent: group }, change: { kind: 'create', name, parent: group } };
  }

  const selected = checkedFolders(options, state, previous);
  const next = extensionsToPause(library, selected, installed);
  const reopen = !same(next, paused);
  const resume = paused.filter(id => !next.includes(id));
  const pause = next.filter(id => !paused.includes(id));
  const lines = [`Checked: ${join(selected)}`, `Pause: ${join(pause)}`, `Restore: ${join(resume)}`];
  if (reopen) lines.push(dryRun ? 'VS Code will reopen this workspace.' : 'Reopen requested. Run ef status when the project returns.');
  return {
    text: lines.join('\n'), data: { selected, pause, resume, reopen, pending: reopen && !dryRun },
    change: { kind: 'switch', ids: selectedIds(library, selected), undo: command === 'undo' }
  };
}

// Build the preview and the exact operation together. The client never supplies an executable plan.
export function planCli(options: Options, state: Snapshot, context: Context) {
  const { command, dryRun } = options;
  const { text, data, change } = plan(options, state, context);
  const reply = { text: (dryRun ? 'Preview · ' : '') + text, data: { command, dryRun, ...data } };
  return { reply, change: dryRun ? undefined : change };
}
