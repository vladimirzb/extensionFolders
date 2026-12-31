import type { parseCli } from './args';
import { extensionIds, folderId, indexFolders, nameError, same, uncategorized, type Library, type Snapshot } from '../folders/library';
import { cascadeChecks, extensionsToPause, previousNames, selectedIds, selectedNames, type FolderSelection } from '../folders/selection';
import type { Reply } from './connection';

type Change =
  | { kind: 'create'; name: string; parent?: string }
  | { kind: 'extensions'; missing: string[]; add: string[]; target?: string }
  | { kind: 'switch'; ids: string[]; undo: boolean };

type Options = ReturnType<typeof parseCli>;
type Context = { self: string; previous?: FolderSelection; inheritedPause: boolean };
type Plan = Reply & { change?: Change };
const join = (items: string[]) => items.join(', ') || 'none';

function findFolder(library: Library, name: string) {
  const match = library.folders.find(f => f.name.toLowerCase() === name.toLowerCase());
  if (!match) throw new Error(`Unknown folder “${name}”. Run ef list.`);
  return match;
}

function report(command: 'status' | 'list', state: Snapshot, canUndo: boolean): Reply {
  const { library, names, paused, stale } = state;
  const status = { selected: names, paused, stale, canUndo };
  const summary = [`Checked: ${join(names)}`, `Paused: ${join(paused)}`];
  if (stale) summary.push('The applied selection is out of date. Review it before switching.');
  if (command === 'status') return { text: summary.join('\n'), data: status };

  const index = indexFolders(library.folders, state.order);
  const levels = new Map<string, number>();
  const lines: string[] = [];
  const folders = index.tree().map(f => {
    const { name, parent, extensions } = f;
    const level = parent ? levels.get(parent)! + 1 : 0;
    levels.set(name, level);
    const indent = '  '.repeat(level);
    lines.push(`${indent}[${names.includes(name) ? 'x' : ' '}] ${name} (${index.members(f).length})`);
    if (extensions.length) lines.push(indent + '    ' + join(extensions));
    return { name, parent, extensions };
  });
  const loose = uncategorized(library, state.installed);
  if (loose.length) lines.push('Uncategorized: ' + join(loose));
  for (const preset of library.presets) lines.push(`Preset · ${preset.name}: ${join(preset.folders)}`);
  return { text: [...lines, ...summary].join('\n'), data: { ...status, folders, uncategorized: loose, presets: library.presets } };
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
  const branches = [];
  for (const name of args) {
    const preset = library.presets.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (preset) for (const member of preset.folders) checked.add(member);
    else branches.push(...index.tree(findFolder(library, name).name).map(f => f.name));
  }
  // Preserve a preset's individual exclusions. Explicit folders include their descendants.
  const rows = index.tree().map(f => ({ id: f.name, parent: f.parent, container: index.isContainer(f) }));
  return [...cascadeChecks(rows, checked, new Set([...checked, ...branches]))];
}

function plan(options: Options, state: Snapshot, { self, previous, inheritedPause }: Context): Plan {
  const { command, args, parent, dryRun } = options;
  const { library, installed, paused } = state;
  if (command === 'status' || command === 'list') return report(command, state, !!previous);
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
  const reopen = inheritedPause || !same(next, paused);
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
