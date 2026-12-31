import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { after, mock, test } from 'node:test';
import { join, normalize, posix } from 'node:path';
import type { ExtensionContext, WebviewView } from 'vscode';
import { displayName, name, publisher } from '../package.json';
import type { Handler } from '../src/cli/connection';
import type { Library, Snapshot } from '../src/folders/library';
import type { SidebarMessage } from '../src/sidebar/messages';
import type { Selection } from '../src/workspace/window';

// VS Code supplies this module at runtime. Load our real commands against a local stand-in.
const vscode = {
  window: {}, commands: {}, extensions: {}, workspace: {}, env: { appRoot: '/code', uriScheme: 'vscode' }, languages: { getLanguages: async () => [] },
  ExtensionMode: { Production: 1 },
  FileType: { File: 1 },
  ConfigurationTarget: { Global: 1 },
  CancellationError: class extends Error {},
  Uri: { file: (path: string) => path, parse: (uri: string) => uri, joinPath: (...parts: string[]) => posix.normalize(parts.join('/')) },
  QuickPickItemKind: { Separator: 1 }, ThemeIcon: class {}, ProgressLocation: { Notification: 1 }, StatusBarAlignment: { Right: 2 }
};
const modules = require('node:module');
const load = modules._load;
const stub = mock.method(modules, '_load', (id: string, ...args: unknown[]) =>
  id === 'vscode' ? vscode : load(id, ...args));
const { activate } = require('../src/extension') as typeof import('../src/extension');
const cliHost = require('../src/cli/host') as typeof import('../src/cli/host');
const pickers = require('../src/sidebar/pickers') as typeof import('../src/sidebar/pickers');
const { rows } = require('../src/sidebar/rows') as typeof import('../src/sidebar/rows');
const view = require('../src/sidebar/view') as typeof import('../src/sidebar/view');
const { initializeProfile, readSelection, writeSelection, resume } = require('../src/workspace/window') as typeof import('../src/workspace/window');
const { profileInfo, switchProfile, applyToAllProfiles, runSyncAction } = require('../src/profiles/registry') as typeof import('../src/profiles/registry');
const { profileSettings } = require('../src/profiles/settings') as typeof import('../src/profiles/settings');
const { profilePreviews, refreshPausedExtensions } = require('../src/profiles/preview') as typeof import('../src/profiles/preview');
stub.mock.restore();

const folder = (label: string) => ({ label, contextValue: 'folder' });
const globalStorage = mkdtempSync(join(tmpdir(), 'ef-commands-'));
after(() => rmSync(globalStorage, { recursive: true, force: true }));
const source = displayName + ' · ';
type ProgressTask = (progress: { report(value: unknown): void }, token: { isCancellationRequested: boolean }) => Promise<void>;
const storage = (values: Record<string, unknown>) => ({
  get: (key: string) => structuredClone(values[key]),
  update: async (key: string, value: unknown) => { values[key] = structuredClone(value); }
});

function profile() {
  const library: Library = { version: 1, presets: [], pinned: [], folders: [
    { name: 'Backend', extensions: ['tools.py'] }, { name: 'Web', extensions: ['tools.web'] }
  ] };
  const shared = { library };
  const calls: unknown[][] = [];
  const messages: string[] = [];
  const inputs: string[] = [];
  const inventory = new Set(['tools.py', 'tools.web']);
  const manifests = new Map<string, object>();
  const prompts: (() => Promise<string>)[] = [];
  Object.assign(vscode.window, {
    showInputBox: async () => inputs.shift(),
    showQuickPick: async () => undefined,
    showWarningMessage: async () => prompts.shift()!(),
    showInformationMessage: async (message: string) => { messages.push(message); },
    showErrorMessage: (message: string) => messages.push(message),
    onDidChangeWindowState() {},
    withProgress: async (_: unknown, run: ProgressTask) => run({ report() {} }, { isCancellationRequested: false })
  });
  const scan = mock.fn(() => [...inventory].map(id => ({
    id, extensionPath: '/fixture/' + id, extensionUri: '/fixture/' + id, packageJSON: manifests.get(id) ?? {}
  })));
  Object.defineProperty(vscode.extensions, 'all', { configurable: true, get: scan });
  Object.assign(vscode.extensions, { getExtension: (id: string) => inventory.has(id) ? { id } : undefined });
  const commands = Object.assign(vscode.commands, { executeCommand: async (...args: unknown[]) => { calls.push(args); } });

  async function open(selection?: Selection | { names: string[]; paused: []; previous?: string[] }, state = { selection }) {
    const actions: Record<string, (arg?: unknown) => Promise<void>> = {};
    const listeners: (() => unknown)[] = [];
    const refresh = () => Promise.all(listeners.map(listener => listener()));
    let snapshot!: () => Snapshot;
    Object.assign(vscode.commands, {
      registerCommand(id: string, handler: typeof actions[string]) { actions[id.split('.')[1]] = handler; }
    });
    Object.assign(vscode.extensions, { onDidChange(handler: () => unknown) { listeners.push(handler); } });
    const syncKeys: string[] = [];
    const context = {
      globalStorageUri: { fsPath: globalStorage },
      globalState: {
        ...storage(shared),
        setKeysForSync(keys: readonly string[]) {
          syncKeys.push(...keys);
        },
      },
      workspaceState: storage(state),
      extension: { id: `${publisher}.${name}` }, logUri: 'test', subscriptions: []
    } as unknown as ExtensionContext;
    let edits!: Parameters<typeof view.createView>[2];
    const showIcons = mock.fn();
    const showGroup = mock.fn<ReturnType<typeof view.createView>['showGroup']>(() => true);
    const sidebar = mock.method(view, 'createView', (_context: ExtensionContext, read: () => Snapshot, actions: typeof edits) => {
      snapshot = read;
      edits = actions;
      return { isVisible: () => true, refresh: read, refreshProfiles: async () => {}, showIcons, showGroup };
    });
    let handle!: Handler;
    const host = mock.method(cliHost, 'registerCli', (_: ExtensionContext, handler: Handler) => { handle = handler; });
    try { await activate(context); } finally { sidebar.mock.restore(); host.mock.restore(); }
    const cli = (...argv: string[]) => handle(argv, async () => assert.fail('Unexpected reopen'));
    return { actions, snapshot, refresh, state, context, syncKeys, showIcons, showGroup, ...edits, cli };
  }
  return { open, shared, inputs, inventory, manifests, prompts, commands, calls, messages, scan };
}

test('prompts, progress and notifications identify the extension once and keep the action label intact', async () => {
  const p = profile();
  const a = await p.open();
  const warning = mock.fn(async (_message: string, _options: { modal: boolean; detail: string }, action: string) => action);
  const progress = mock.fn(async (_options: { title: string }, run: ProgressTask) =>
    run({ report() {} }, { isCancellationRequested: false }));
  Object.assign(vscode.window, { showWarningMessage: warning, withProgress: progress });
  await a.actions.uninstall(folder('Web'));
  const [message, options, action] = warning.mock.calls[0].arguments;
  assert.equal(message, source + 'Uninstall extensions from Web?');
  assert.equal(options.modal, true);
  assert.match(options.detail, /may be removed from ALL VS Code profiles[^]*tools.web/);
  assert.equal(action, 'Uninstall');
  assert.equal(progress.mock.calls[0].arguments[0].title, source + 'Uninstall extensions');
  pickers.reportError(new Error(source + 'Already labeled'));
  assert.deepEqual(p.messages, [source + 'Uninstalled extensions from Web. VS Code may require a reload.', source + 'Already labeled']);
});

test('ef list and status use the visible inventory and separate saved checks from paused tools', async () => {
  const p = profile();
  p.inventory.delete('tools.web');
  p.inventory.add('tools.other');
  p.shared.library.folders[0].extensions.push('missing.item');
  const web = { id: 'tools.web', label: 'Web', dependencies: [], pack: [] };
  const a = await p.open({ ids: ['folder:Backend'], paused: [web], previous: [] });
  const result = await a.cli('list', '--json');
  assert.deepEqual(result.data, {
    command: 'list', dryRun: false, selected: ['Backend'], paused: ['tools.web'], stale: false, canUndo: true,
    folders: [{ name: 'Backend', parent: undefined, extensions: ['tools.py'] },
      { name: 'Web', parent: undefined, extensions: ['tools.web'] }],
    presets: [], uncategorized: ['tools.other']
  });
  assert.equal(result.text, '');
  assert.equal((await a.cli('status', '--json')).text, '');
  const plain = await a.cli('list');
  assert.match(plain.text, /\[x\] Backend/);
  assert.doesNotMatch(plain.text, /missing.item/);
  assert.match((await a.cli('status')).text, /Paused: tools.web/);
  assert.deepEqual((await a.cli('undo', '--dry-run')).data, {
    command: 'undo', dryRun: true, selected: ['Backend', 'Web'], pause: [], resume: ['tools.web'], reopen: true, pending: false
  });
  assert.deepEqual(a.snapshot().paused, ['tools.web']);
});

test('a deeply nested backup fits in CLI replies without including display text or custom images in JSON', async () => {
  const p = profile();
  p.shared.library.folders = Array.from({ length: 3000 }, (_, i) =>
    ({ name: 'F' + i, parent: i ? 'F' + (i - 1) : undefined, extensions: [], icon: 'private-image' }));
  const a = await p.open();
  const json = await a.cli('list', '--json');
  assert.equal(json.text, '');
  assert.equal(Reflect.get(json.data, 'folders').length, 3000);
  assert.doesNotMatch(JSON.stringify(json), /private-image/);
  const plain = await a.cli('list');
  assert.match(plain.text, /F2999/);
  assert.ok(JSON.stringify(plain).length < 1_000_000);
});

test('ef previews nested folders, preserves preset exclusions and checks changes without a reopen', async () => {
  const p = profile();
  p.shared.library.folders.push({ name: 'React', parent: 'Web', extensions: [] });
  p.shared.library.presets.push({ name: 'Both', folders: ['Backend', 'Web'] });
  const a = await p.open();
  assert.deepEqual((await a.cli('activate', 'web', '--dry-run')).data, {
    command: 'activate', dryRun: true, selected: ['Web', 'React'], pause: ['tools.py'], resume: [], reopen: true, pending: false
  });
  assert.deepEqual(a.snapshot().names, ['Backend', 'Web', 'React']);
  await assert.rejects(a.cli('activate', 'Web', 'Unknown'), /Unknown folder/);
  await assert.rejects(a.cli('undo'), /No switch/);
  await a.cli('activate', 'Both');
  assert.deepEqual(a.snapshot().names, ['Backend', 'Web']);
  await a.cli('enable', 'React');
  assert.deepEqual(a.snapshot().names, ['Backend', 'Web', 'React']);
  await a.cli('undo');
  assert.deepEqual(a.snapshot().names, ['Backend', 'Web']);
  await a.cli('restore');
  assert.deepEqual(a.snapshot().names, ['Backend', 'Web', 'React']);
  assert.deepEqual(p.calls, []);
});

test('legacy empty checks start enabled, while explicit all-off survives reopening and Undo', async () => {
  const p = profile();
  for (const folder of p.shared.library.folders) folder.extensions = [];
  const a = await p.open({ ids: [], paused: [] });
  assert.deepEqual(a.snapshot().names, ['Backend', 'Web']);
  await a.actions.switch({ folderIds: [] });
  const b = await p.open(undefined, a.state);
  assert.deepEqual(b.snapshot().names, []);
  assert.equal(b.snapshot().stale, false);
  await b.actions.undo();
  assert.deepEqual(b.snapshot().names, ['Backend', 'Web']);
  await b.actions.switch({ folderIds: [] });
  await b.cli('restore');
  await b.cli('undo');
  assert.deepEqual(b.snapshot().names, []);
});

test('all-off distinguishes paused tools from tools that returned after restart', async () => {
  const p = profile();
  const a = await p.open();
  const paused = [...a.snapshot().installed.values()];
  await writeSelection(a.context, { ids: [], paused, previous: 'all' });
  p.inventory.clear();
  assert.deepEqual(a.snapshot().names, []);
  assert.equal(a.snapshot().stale, false);
  assert.deepEqual((await a.cli('restore', '--dry-run')).data, {
    command: 'restore', dryRun: true, selected: ['Backend', 'Web'], pause: [], resume: ['tools.py', 'tools.web'], reopen: true, pending: false
  });
  p.inventory.add('tools.web');
  assert.deepEqual(a.snapshot().paused, ['tools.py']);
  assert.equal(a.snapshot().stale, true);
  const webview = { asWebviewUri: (uri: string) => uri } as unknown as WebviewView['webview'];
  const items = rows(a.context, a.snapshot(), webview);
  assert.deepEqual(items.filter(item => 'extensionId' in item).map(item => [item.extensionId, item.description]),
    [['tools.py', 'Paused'], ['tools.web', 'Enabled']]);
});

test('regrouping updates parent checks everywhere without overwriting a useful Undo', async () => {
  const p = profile();
  p.shared.library.presets.push({ name: 'Stack', folders: ['Web', 'Backend'] });
  const a = await p.open();
  await a.cli('create', 'Spare');
  await a.cli('activate', 'Stack');
  await a.cli('create', 'Languages');
  const parent = a.snapshot().saved.folders.at(-1)!.id!;
  await a.moveFolders(['folder:Backend', 'folder:Web'], parent);
  const expected = ['Backend', 'Web', 'Languages'];
  assert.deepEqual(a.snapshot().names, expected);
  assert.deepEqual(Reflect.get((await a.cli('status', '--json')).data, 'selected'), expected);
  for (const args of [['activate', 'Stack'], ['enable', 'Backend'], ['activate', 'Web', 'Backend']]) {
    assert.deepEqual(new Set(Reflect.get((await a.cli(...args, '--dry-run')).data, 'selected')), new Set(expected));
  }
  const items = rows(a.context, a.snapshot(), { asWebviewUri: (uri: string) => uri } as unknown as WebviewView['webview']);
  assert.equal(items.find(r => r.contextValue === 'preset')?.description, '✓ Active');
  assert.deepEqual(p.shared.library.presets[0].folders, ['Web', 'Backend']);
  await a.actions.switch({ folderIds: ['folder:Web', 'folder:Backend', parent] });
  await a.cli('undo');
  assert.ok(a.snapshot().names.includes('Spare'));
  p.prompts.push(async () => 'Delete');
  await a.actions.deleteFolders({ folderIds: ['folder:Web', 'folder:Backend'] });
  assert.deepEqual(a.snapshot().saved.folders.map(f => f.name), ['Spare', 'Languages']);
});

test('Undo cannot disable every tool when the previous folder was deleted', async () => {
  const p = profile();
  const a = await p.open({ ids: ['folder:Backend', 'folder:Web'], previous: ['folder:Deleted'], paused: [] });
  for (const command of ['list', 'status']) {
    assert.equal(Reflect.get((await a.cli(command, '--json')).data, 'canUndo'), false);
  }
  await assert.rejects(a.cli('undo', '--dry-run'), /no longer exist/);
  await a.actions.undo();
  assert.match(p.messages.at(-1)!, /no longer exist/);
  await a.cli('restore');
  await a.cli('create', 'Rust');
  assert.deepEqual(a.snapshot().names, ['Backend', 'Web', 'Rust']);
});

test('ef creates folders and shares installed tools without erasing hidden assignments or adding duplicates', async () => {
  const p = profile();
  p.shared.library.folders[0].extensions.push('missing.item');
  const a = await p.open();
  await a.cli('create', 'React', '--parent', 'web', '--dry-run');
  assert.equal(p.shared.library.folders.length, 2);
  await a.cli('create', 'React', '--parent', 'web');
  await assert.rejects(a.cli('create', 'react'), /already in use/);
  await assert.rejects(a.cli('create', 'UI', '--parent', 'Missing'), /Unknown folder/);
  await assert.rejects(a.cli('add', 'missing.item', '--folder', 'React'), /Install or enable/);
  await a.cli('add', 'TOOLS.WEB', '--folder', 'react');
  await a.cli('install', 'tools.web', '--folder', 'React');
  const [backend, web, react] = a.snapshot().saved.folders;
  assert.equal(react.parent, 'Web');
  assert.ok(react.id);
  assert.deepEqual(react.extensions, web.extensions);
  assert.deepEqual(backend.extensions, ['tools.py', 'missing.item']);
  assert.deepEqual(p.calls, []);
});

test('two hosts cannot commit competing edits, even before the other host receives the update', async t => {
  const p = profile();
  const a = await p.open(), b = await p.open();
  const stale = structuredClone(p.shared);
  const update = a.context.globalState.update;
  Object.assign(a.context.globalState, { update: async (key: string, value: unknown) => {
    if (key === 'library') await assert.rejects(b.cli('create', 'Concurrent'), /another window/i);
    await update(key, value);
  } });
  await a.cli('create', 'First');
  const later = Date.now() + 120_000;
  t.mock.method(Date, 'now', () => later);
  const get = b.context.globalState.get;
  Object.assign(b.context.globalState, { get: storage(stale).get });
  await assert.rejects(b.cli('create', 'Outdated'), /changed in another window/);
  Object.assign(b.context.globalState, { get });
  await b.cli('create', 'Retried');
  assert.deepEqual(p.shared.library.folders.map(f => f.name), ['Backend', 'Web', 'First', 'Retried']);
});

test('a stale whole-profile flush waits for another window’s layout before saving sort order', async () => {
  const p = profile();
  const a = await p.open(), b = await p.open();
  const cache = structuredClone(p.shared);
  const writes: string[] = [];
  Object.assign(b.context.globalState, {
    get: storage(cache).get,
    update: async (key: string, value: unknown) => {
      writes.push(key);
      await storage(cache).update(key, value);
      for (const key of Object.keys(p.shared)) Reflect.deleteProperty(p.shared, key);
      Object.assign(p.shared, structuredClone(cache));
    }
  });
  Object.assign(vscode.window, { showQuickPick: async () => ({ order: 'az' }) });
  await a.cli('create', 'Zebra');
  setTimeout(() => Object.assign(cache, structuredClone(p.shared)), 60);
  await b.actions.sort();
  assert.ok(writes.includes('folderOrder'));
  assert.equal(a.snapshot().order, 'az');
  assert.equal(p.shared.library.folders.at(-1)?.name, 'Zebra');
  await a.cli('create', 'More');
  assert.equal(p.shared.library.folders.at(-1)?.name, 'More');
});

test('recovering an old revision mismatch requires consent and preserves the current layout', async () => {
  const p = profile();
  const a = await p.open();
  const { key } = a.context.globalState.get<{ key: string }>('localProfile')!;
  const stamp = join(globalStorage, 'library-' + key);
  const marker = JSON.stringify({ pid: process.pid, revision: 100 });
  writeFileSync(stamp, marker);
  await assert.rejects(a.cli('create', 'Rejected'), /Recover Folder Saves/);
  p.prompts.push(async () => 'Cancel', async () => {
    p.shared.library.folders[0].name = 'Synced';
    return 'Keep Current Layout';
  }, async () => 'Keep Current Layout');
  await a.actions.recoverSaves();
  assert.equal(readFileSync(stamp, 'utf8'), marker);
  await a.actions.recoverSaves();
  assert.match(p.messages.at(-1)!, /changed in another window/);
  assert.equal(readFileSync(stamp, 'utf8'), marker);
  await a.actions.recoverSaves();
  await a.cli('create', 'New');
  assert.deepEqual(p.shared.library.folders.map(f => f.name), ['Synced', 'Web', 'New']);
});

test('abandoned empty and truncated legacy save locks can be retried without taking a fresh lock', async () => {
  const a = await profile().open();
  const { key } = a.context.globalState.get<{ key: string }>('localProfile')!;
  const lock = join(globalStorage, 'library-' + key + '.lock');
  for (const [i, data] of ['', '{"pid":'].entries()) {
    writeFileSync(lock, data);
    await assert.rejects(a.cli('create', 'Early'), /another window/i);
    assert.equal(readFileSync(lock, 'utf8'), data);
    utimesSync(lock, 1, 1);
    await assert.rejects(a.cli('create', 'Interrupted'), /another window/i);
    await a.cli('create', 'Retried' + i);
  }
});

test('a crashed host leaves an identifiable lock even before writing a revision', async t => {
  const a = await profile().open();
  const { key } = a.context.globalState.get<{ key: string }>('localProfile')!;
  const lock = join(globalStorage, 'library-' + key + '.lock');
  mkdirSync(lock);
  const token = join(lock, '456-' + randomUUID());
  writeFileSync(token, '');
  const probe = t.mock.method(process, 'kill', () => true);
  await assert.rejects(a.cli('create', 'Busy'), /another window/i);
  assert.equal(readFileSync(token, 'utf8'), '');
  probe.mock.mockImplementation(() => { throw Object.assign(new Error(), { code: 'ESRCH' }); });
  await assert.rejects(a.cli('create', 'Interrupted'), /another window/i);
  await a.cli('create', 'Retried');
  assert.equal(a.snapshot().saved.folders.at(-1)?.name, 'Retried');
});

test('a failed profile save releases its lock and other profiles can save independently', async () => {
  const p = profile();
  const a = await p.open(), b = await profile().open();
  const update = a.context.globalState.update;
  Object.assign(a.context.globalState, { update: async (key: string) => {
    if (key !== 'library') return;
    await b.cli('create', 'Independent');
    throw new Error('Save failed');
  } });
  await assert.rejects(a.cli('create', 'Lost'), /Save failed/);
  Object.assign(a.context.globalState, { update });
  await a.cli('create', 'Retried');
  assert.deepEqual(p.shared.library.folders.map(f => f.name), ['Backend', 'Web', 'Retried']);
  assert.equal(b.snapshot().saved.folders.at(-1)?.name, 'Independent');
});

test('a lock left by an exited host allows a retry without overriding a synced layout', async t => {
  const p = profile();
  const a = await p.open();
  await a.cli('create', 'Local');
  const { key } = a.context.globalState.get<{ key: string }>('localProfile')!;
  const lock = join(globalStorage, 'library-' + key + '.lock');
  writeFileSync(lock, JSON.stringify({ pid: 456, revision: 2 }));
  const probe = t.mock.method(process, 'kill', () => { throw Object.assign(new Error(), { code: 'ESRCH' }); });
  await assert.rejects(a.cli('create', 'Interrupted'), /another window/i);
  assert.deepEqual(probe.mock.calls[0].arguments, [456, 0]);
  p.shared.library.folders[0].name = 'Synced';
  const b = await p.open();
  await b.cli('create', 'Retried');
  assert.deepEqual(p.shared.library.folders.map(f => f.name), ['Synced', 'Web', 'Local', 'Retried']);
});

test('a replay of startup state between ef commands keeps the latest saved layout and yields to sync', async () => {
  const p = profile();
  Reflect.deleteProperty(p.shared, 'library');
  const a = await p.open();
  const startup = a.context.globalState.get('starterLibrary');
  await a.cli('create', 'React');
  const old = structuredClone(p.shared.library);
  await a.cli('add', 'tools.web', '--folder', 'React');
  const current = structuredClone(p.shared.library);
  await a.context.globalState.update('library', undefined);
  await a.context.globalState.update('starterLibrary', startup);
  assert.deepEqual(a.snapshot().library.folders.find(f => f.name === 'React')?.extensions, ['tools.web']);
  await a.context.globalState.update('library', old);
  setTimeout(() => { p.shared.library = current; }, 10);
  await a.cli('create', 'Testing', '--parent', 'React');
  assert.deepEqual(p.shared.library.folders.at(-2)?.extensions, ['tools.web']);
  p.shared.library.folders[0].name = 'Synced';
  assert.equal(a.snapshot().library.folders[0].name, 'Synced');
});

test('an install event can save the inventory while the CLI assigns the new tool', async t => {
  const p = profile();
  const a = await p.open();
  const update = a.context.globalState.update;
  let started!: () => void;
  const saving = new Promise<void>(resolve => { started = resolve; });
  let refresh: Promise<unknown> | undefined;
  Object.assign(a.context.globalState, { update: async (key: string, value: unknown) => {
    if (key === 'seenExtensions') {
      started();
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    await update(key, value);
  } });
  p.prompts.push(async () => 'Install');
  t.mock.method(p.commands, 'executeCommand', async () => {
    p.inventory.add('new.tool');
    refresh = a.refresh();
    await saving;
  });
  await a.cli('install', 'new.tool', '--folder', 'Web');
  await refresh;
  assert.deepEqual(a.snapshot().saved.folders[1].extensions, ['tools.web', 'new.tool']);
  assert.ok(a.context.globalState.get<string[]>('seenExtensions')?.includes('new.tool'));
  assert.deepEqual(p.messages, []);
});

test('ef validates all IDs and the destination before installing, and requires consent even for JSON', async () => {
  const p = profile();
  const a = await p.open();
  await assert.rejects(a.cli('install', 'new.tool', 'bad'), /publisher.name/);
  await assert.rejects(a.cli('install', 'new.tool', '--folder', 'Gone'), /Unknown folder/);
  await assert.rejects(a.cli('install', 'vscode.html'), /Built-in/);
  await assert.rejects(a.cli('install', a.context.extension.id), /Extension Folders/);
  const args = ['install', 'tools.web', 'new.tool', '--folder', 'Web', '--json'];
  assert.deepEqual((await a.cli(...args, '--dry-run')).data, {
    command: 'install', dryRun: true, folder: 'Web', install: ['new.tool'], add: ['new.tool']
  });
  p.prompts.push(async () => 'Cancel', async () => {
    await assert.rejects(a.cli('create', 'Concurrent'), /busy/);
    return 'Install';
  });
  await assert.rejects(a.cli(...args), /cancelled/);
  assert.deepEqual(p.calls, []);
  const install = mock.method(p.commands, 'executeCommand', async (_cmd: string, id: string) => {
    p.inventory.add(id);
    await a.refresh();
  });
  try { await a.cli(...args); } finally { install.mock.restore(); }
  assert.deepEqual(install.mock.calls.map(call => call.arguments), [['workbench.extensions.installExtension', 'new.tool']]);
  assert.deepEqual(a.snapshot().library.folders[1].extensions, ['tools.web', 'new.tool']);
  assert.deepEqual(p.messages, []);
});

test('ef assigns successful installs even when others fail or require a reload', async () => {
  const p = profile();
  const a = await p.open();
  p.prompts.push(async () => 'Install');
  Object.assign(p.commands, { executeCommand: async (_cmd: string, id: string) => {
    if (id === 'new.broken') throw new Error('install failed');
    if (id === 'new.ready') p.inventory.add(id);
    await a.refresh();
  } });
  await assert.rejects(a.cli('install', 'new.broken', 'new.ready', 'new.pending', '--folder', 'Web', '--json'),
    /new.broken — install failed\nEnable or reload before continuing · new.pending\nAdded to Web: new.ready/);
  assert.deepEqual(a.snapshot().saved.folders[1].extensions, ['tools.web', 'new.ready']);
  assert.deepEqual(p.messages, []);
});

test('ef keeps completed folder assignments on progress cancellation and never redirects them to a replacement', async () => {
  const p = profile();
  const a = await p.open();
  p.prompts.push(async () => 'Install', async () => 'Install');
  const token = { isCancellationRequested: false };
  Object.assign(vscode.window, { withProgress: async (_: unknown, run: ProgressTask) => run({ report() {} }, token) });
  Object.assign(p.commands, { executeCommand: async (_cmd: string, id: string) => {
    p.inventory.add(id);
    token.isCancellationRequested = true;
    if (id === 'new.later') p.shared.library.folders[1].id = 'replaced';
  } });
  await assert.rejects(a.cli('install', 'new.first', 'new.second', '--folder', 'Web'), /Cancelled.*\nAdded to Web: new.first/);
  assert.deepEqual(a.snapshot().saved.folders[1].extensions, ['tools.web', 'new.first']);
  token.isCancellationRequested = false;
  await assert.rejects(a.cli('install', 'new.later', '--folder', 'Web'), /changed in another window/);
  assert.deepEqual(a.snapshot().saved.folders[1].extensions, ['tools.web', 'new.first']);
});

test('ef will not install into a folder replaced during approval', async () => {
  const p = profile();
  const a = await p.open();
  p.prompts.push(async () => {
    p.shared.library.folders[1].id = 'replaced';
    return 'Install';
  });
  await assert.rejects(a.cli('install', 'new.tool', '--folder', 'Web'), /changed in another window/);
  assert.deepEqual(p.calls, []);
});

test('ef rechecks the destination after reinstalling a hidden folder member', async () => {
  const p = profile();
  p.inventory.delete('tools.web');
  const a = await p.open();
  p.prompts.push(async () => 'Install');
  Object.assign(p.commands, { executeCommand: async () => {
    p.inventory.add('tools.web');
    p.shared.library.folders[1].id = 'replacement';
  } });
  await assert.rejects(a.cli('install', 'tools.web', '--folder', 'Web'), /changed in another window/);
});

test('Settings Sync registers only the saved library and leaves it intact on activation', async () => {
  const { open, shared, inventory } = profile();
  inventory.delete('tools.py');
  const before = structuredClone(shared.library);
  const { syncKeys } = await open();
  assert.deepEqual(syncKeys, ['library']);
  assert.deepEqual(shared.library, before);
});

test('the cloud menu routes only explicit actions to native sync and the existing JSON commands', async () => {
  const { calls, messages } = profile();
  const actions = ['configure', 'syncNow', 'showSyncedData', 'turnOn', 'manage'] as const;
  const commands = actions.map(action => 'workbench.userDataSync.actions.' + action);
  const status = mock.fn();
  Object.assign(vscode.commands, { getCommands: async () => commands });
  Object.assign(vscode.window, { setStatusBarMessage: status });
  for (const action of actions) await runSyncAction(action);
  await runSyncAction('turnOff' as never);
  await runSyncAction('constructor' as never);
  await runSyncAction(['syncNow'] as never);
  await runSyncAction('export');
  await runSyncAction('import');
  assert.deepEqual(calls, [...commands, 'extensionFolders.export', 'extensionFolders.import'].map(id => [id]));
  assert.equal(status.mock.callCount(), 1);
  assert.match(status.mock.calls[0].arguments[0], /^\$\(sync\) Extension Folders · Settings Sync requested/);
  assert.deepEqual(messages, []);
});

test('missing sync commands, failures and cancellations leave local backups available', async () => {
  const { calls, messages } = profile();
  const status = mock.fn();
  const warning = mock.fn();
  Object.assign(vscode.window, { showWarningMessage: warning, setStatusBarMessage: status });
  Object.assign(vscode.commands, { getCommands: async () => [] });
  await runSyncAction('configure');
  assert.equal(warning.mock.callCount(), 1);
  assert.match(warning.mock.calls[0].arguments[0], /^Extension Folders · /);
  await runSyncAction('export');
  assert.deepEqual(calls, [['extensionFolders.export']]);
  Object.assign(vscode.commands, {
    getCommands: async () => ['workbench.userDataSync.actions.syncNow'],
    executeCommand: async () => { throw new vscode.CancellationError(); }
  });
  await runSyncAction('syncNow');
  Object.assign(vscode.commands, { executeCommand: async () => { throw new Error('Offline'); } });
  await runSyncAction('syncNow');
  assert.deepEqual(messages, [source + 'Settings Sync · Offline']);
  assert.equal(status.mock.callCount(), 0);
});

test('a new profile starts from its own tags, leaves sync alone and never rebuilds saved folders', async () => {
  const p = profile();
  Reflect.deleteProperty(p.shared, 'library');
  p.inventory.clear();
  p.inventory.add('demo.notebooks').add('demo.compiler').add('demo.unknown');
  p.manifests.set('demo.notebooks', { keywords: ['Jupyter'] });
  p.manifests.set('demo.compiler', { keywords: ['python'] });
  const a = await p.open();
  Object.assign(vscode.workspace, { getConfiguration: () => ({ get: () => 'Dark Modern' }) });
  assert.equal((await profileInfo(a.context)).layoutSaved, false);
  assert.deepEqual(a.snapshot().library.folders.map(f => [f.name, f.extensions]), [
    ['Python & Notebooks', []], ['Python', ['demo.compiler']], ['Jupyter', ['demo.notebooks']]
  ]);
  assert.equal(p.shared.library, undefined);
  p.inputs.push('Notebooks');
  await a.actions.rename(folder('Jupyter'));
  assert.equal((await profileInfo(a.context)).layoutSaved, true);
  p.manifests.set('demo.compiler', { keywords: ['rust'] });
  const b = await p.open();
  assert.deepEqual(b.snapshot().library.folders.map(f => f.name), ['Python & Notebooks', 'Python', 'Notebooks']);
  assert.equal(b.snapshot().library.folders.at(-1)?.parent, 'Python & Notebooks');
  assert.deepEqual(p.calls, []);
});

test('two profiles sharing a workspace isolate checked folders, undo and the paused tool inventory', async () => {
  const first = profile();
  const a = await first.open({ names: ['Backend'], previous: ['Web'], paused: [] });
  assert.equal(a.state.selection, undefined);
  assert.deepEqual(readSelection(a.context).ids, ['folder:Backend']);
  const paused = { id: 'tools.extra', label: 'Extra', dependencies: [], pack: [] };
  await writeSelection(a.context, { ...readSelection(a.context), paused: [paused] });

  const other = profile();
  const b = await other.open(undefined, a.state);
  assert.deepEqual(b.snapshot().names, ['Backend', 'Web']);
  assert.equal(b.snapshot().installed.has(paused.id), false);
  assert.equal(readSelection(b.context).previous, undefined);
  await b.actions.switch(['Web', 'Backend']);
  assert.deepEqual(b.snapshot().names, ['Backend', 'Web']);
  assert.deepEqual((await other.open()).snapshot().names, ['Backend', 'Web']);

  const back = await first.open(undefined, a.state);
  assert.deepEqual(back.snapshot().names, ['Backend']);
  assert.deepEqual(back.snapshot().paused, ['tools.extra']);
  assert.deepEqual(readSelection(back.context).previous, ['folder:Web']);
});

test('a fresh profile cannot claim the workspace selection from before the upgrade', async () => {
  const p = profile();
  Reflect.deleteProperty(p.shared, 'library');
  const a = await p.open({ ids: ['folder:Python'], paused: [] });
  assert.equal(readSelection(a.context).ids, 'all');
  assert.equal(readSelection((await p.open(undefined, a.state)).context).ids, 'all');
  const unrelated = profile();
  assert.equal(readSelection((await unrelated.open(undefined, a.state)).context).ids, 'all');
  assert.ok(a.state.selection);
  const existing = profile();
  existing.shared.library.folders[0].name = 'Python';
  const b = await existing.open(undefined, a.state);
  assert.deepEqual(b.snapshot().names, ['Python']);
});

test('only a different profile in the window with CLI pauses needs a clean reopen', async () => {
  const a = await profile().open();
  const b = await profile().open();
  const state = a.context.workspaceState;
  const owner = a.context.globalState.get<{ key: string }>('localProfile')!;
  await state.update('windowPause', { window: 'test', profile: owner.key });
  assert.equal((await initializeProfile(a.context)).inheritedPause, false);
  const other = { ...b.context, workspaceState: state };
  assert.equal((await initializeProfile(other)).inheritedPause, true);
  await state.update('windowPause', { window: 'old instance', profile: owner.key });
  assert.equal((await initializeProfile(other)).inheritedPause, false);
});

test('an unfinished profile switch cannot persist or act on a partial inventory', async () => {
  const p = profile();
  Reflect.deleteProperty(p.shared, 'library');
  const state = { selection: undefined, windowPause: { profile: 'other', window: 'test' } };
  const a = await p.open(undefined, state);
  await new Promise(resolve => setImmediate(resolve));
  p.inventory.add('tools.new');
  await a.refresh();
  for (const args of [['create', 'Partial'], ['list'], ['activate', 'Python', '--dry-run'], ['install', 'tools.app']]) {
    await assert.rejects(a.cli(...args), /Finish profile switch/);
  }
  await a.actions.create();
  await a.actions.autoCreate();
  await a.actions.uninstall(folder('Python'));
  await a.moveFolders(['folder:Python'], 'folder:Rust');
  assert.match(p.messages.at(-1)!, /Finish profile switch/);
  for (const key of ['library', 'starterLibrary', 'seenExtensions']) assert.equal(a.context.globalState.get(key), undefined);
  assert.deepEqual(p.calls, []);
  await a.actions.manageProfiles();
  assert.deepEqual(p.calls, [['workbench.profiles.actions.manageProfiles']]);
});

function previewFixture() {
  const files = new Map<string, string>();
  const reads: string[] = [];
  const put = (path: string, data: unknown) => files.set(path, JSON.stringify(data));
  const entry = (id: string, shared = false) => ({
    identifier: { id }, relativeLocation: id + '-1', version: '1', metadata: { isApplicationScoped: shared }
  });
  const defaults = { id: '__default__profile__', active: true, name: 'Default' };
  const python = { id: '-py', active: false, name: 'Python' };
  put('/extensions/extensions.json', [entry('local.self', true), entry('vscode.git'), entry('dev.shared', true), entry('dev.web')]);
  put('/User/profiles/-py/extensions.json', [entry('dev.Python'), entry('dev.python'), entry('old.shared', true)]);
  put('/extensions/dev.python-1/package.json', { displayName: '%name%', keywords: ['python'] });
  put('/extensions/dev.python-1/package.nls.json', { name: 'Python Tools' });
  const shared: string[] = [];
  Object.assign(vscode.workspace, {
    getConfiguration: () => ({ get: () => shared, inspect: () => ({ globalValue: 19 }) }),
    fs: {
      readFile: async (uri: string) => {
        const path = posix.normalize(uri);
        reads.push(path);
        if (!files.has(path)) throw { code: 'FileNotFound' };
        return Buffer.from(files.get(path)!);
      },
      createDirectory: async () => {},
      writeFile: async (uri: string, data: Buffer) => files.set(posix.normalize(uri), data.toString())
    }
  });
  const previews = profilePreviews({
    extension: { id: 'local.self' }, extensionMode: 1, extensionUri: '/extensions/local.self-1',
    globalStorageUri: '/User/globalStorage/local.self'
  } as unknown as ExtensionContext);
  return { files, reads, put, entry, defaults, python, previews, shared };
}

test('older pauses recover icons once without changing folder checks or Undo', async () => {
  const a = await profile().open();
  const { put, reads } = previewFixture();
  put('/extensions/dev.web-1/package.json', { icon: 'images/web.png' });
  put('/extensions/dev.shared-1/package.json', {});
  Object.assign(a.context, { extensionMode: 1, extensionUri: '/extensions/local.self-1', globalStorageUri: '/User/globalStorage/local.self' });
  const paused = ['dev.web', 'dev.shared'].map(id => ({ id, label: id, dependencies: [], pack: [] }));
  await writeSelection(a.context, { ids: [], previous: 'all', paused });
  await refreshPausedExtensions(a.context);
  const state = readSelection(a.context);
  assert.deepEqual(state.ids, []);
  assert.equal(state.previous, 'all');
  assert.deepEqual(state.paused.map(tool => tool.icon), [{ root: '/extensions/dev.web-1', path: 'images/web.png' }, null]);
  reads.length = 0;
  await refreshPausedExtensions(a.context);
  assert.ok(!reads.some(path => path.endsWith('/package.json')));
});

test('paused updates retain prior metadata until the new manifest can refresh dependencies, pack and icon', async () => {
  const p = profile();
  p.inventory.clear();
  const { context, cli } = await p.open();
  const { put, reads, entry } = previewFixture();
  Object.assign(context, { extensionMode: 1, extensionUri: '/extensions/local.self-1', globalStorageUri: '/User/globalStorage/local.self' });
  const paused: Selection['paused'] = ['tools.web', 'tools.py'].map(id => ({ id, label: id, version: '1', dependencies: [], pack: [], icon: null }));
  paused[0].icon = { root: '/extensions/tools.web-1', path: 'old.png' };
  await writeSelection(context, { ids: [], previous: 'all', paused });
  put('/extensions/extensions.json', [{ ...entry('tools.web'), version: '2', relativeLocation: 'tools.web-2' }, entry('tools.py')]);
  await refreshPausedExtensions(context);
  assert.deepEqual(readSelection(context).paused, paused);
  put('/extensions/tools.web-2/package.json', { version: '1' });
  await refreshPausedExtensions(context);
  assert.deepEqual(readSelection(context).paused, paused);
  put('/extensions/tools.web-2/package.json', {
    version: '2', icon: 'web.png', extensionDependencies: ['tools.py'], extensionPack: ['tools.extra']
  });
  await refreshPausedExtensions(context);
  const [web] = readSelection(context).paused;
  assert.deepEqual(web.icon, { root: '/extensions/tools.web-2', path: 'web.png' });
  assert.deepEqual(web.pack, ['tools.extra']);
  assert.deepEqual((await cli('activate', 'Web', '--dry-run', '--json')).data, {
    command: 'activate', dryRun: true, selected: ['Web'], pause: [], resume: ['tools.web', 'tools.py'], reopen: true, pending: false
  });
  reads.length = 0;
  await refreshPausedExtensions(context);
  assert.ok(!reads.some(path => path.endsWith('/package.json')));
});

test('only a readable active profile index can remove stale pauses after an external uninstall', async () => {
  const { context } = await profile().open();
  const { files, put, python } = previewFixture();
  Object.assign(context, { extensionMode: 1, extensionUri: '/extensions/local.self-1', globalStorageUri: '/User/globalStorage/local.self' });
  const paused = ['dev.python', 'dev.shared', 'dev.removed'].map(id => ({ id, label: id, version: '1', dependencies: [], pack: [], icon: null }));
  await writeSelection(context, { ids: ['folder:Backend'], paused });
  await refreshPausedExtensions(context);
  assert.deepEqual(readSelection(context).paused, paused);
  const file = '/User/profiles/-py/extensions.json';
  const entries = files.get(file)!;
  put('/User/globalStorage/storage.json', {
    userDataProfiles: [{ location: python.id, name: python.name }],
    profileAssociations: { workspaces: { 'file:///app': python.id } }
  });
  Object.assign(vscode.workspace, { workspaceFile: 'file:///app' });
  Object.assign(vscode.commands, { getCommands: async () => ['workbench.profiles.actions.profileEntry.' + python.id] });
  try {
    files.delete(file);
    await refreshPausedExtensions(context);
    assert.deepEqual(readSelection(context).paused, paused);
    files.set(file, entries);
    await refreshPausedExtensions(context);
    assert.deepEqual(readSelection(context).paused, paused.slice(0, 2));
    assert.deepEqual(readSelection(context).ids, ['folder:Backend']);
  } finally {
    Reflect.deleteProperty(vscode.workspace, 'workspaceFile');
    Reflect.deleteProperty(vscode.commands, 'getCommands');
  }
});

test('profile previews load on demand, deduplicate shared tools and refresh the cached inventory after installs', async () => {
  const { previews, defaults, python, reads, files, put, entry } = previewFixture();
  files.set('/User/profiles/-py/settings.json', `{
    // Ignored comment
    "workbench.colorTheme": "Light // Modern,}", /* inline */
    "editor.fontSize": 15, "editor.tabSize": 2,
    "other.setting": "private-value",
  }`);
  assert.equal(reads.length, 0);
  const result = await previews.read(python, defaults);
  const summary = result.summary!;
  assert.deepEqual(result.current?.map(t => t.id), ['dev.shared', 'dev.web']);
  assert.deepEqual(summary.extensions.map(t => t.id), ['dev.python', 'dev.shared']);
  assert.equal(summary.extensions[0].label, 'Python Tools');
  assert.equal(summary.automatic, true);
  assert.deepEqual(summary.groups.map(g => g.name), ['Python', 'Uncategorized']);
  assert.deepEqual([summary.theme, summary.fontSize, summary.tabSize], ['Light // Modern,}', 15, 2]);
  assert.doesNotMatch(JSON.stringify(result), /private-value|other.setting/);
  await previews.read(python);
  assert.equal(reads.filter(p => p.endsWith('dev.python-1/package.json')).length, 1);
  put('/User/profiles/-py/extensions.json', [entry('dev.new')]);
  assert.deepEqual((await previews.read(python)).summary?.extensions.map(t => t.id), ['dev.new', 'dev.shared']);
});

test('profile previews cache installed PNGs and reject external, oversized and invalid images', async () => {
  const { previews, python, put, entry } = previewFixture();
  const png = readFileSync('icon.png');
  const paths = ['images/tool.png', '../private.png', 'https://host/image.png', 'large.png', 'invalid.png'];
  const ids = ['dev.python', 'dev.parent', 'dev.url', 'dev.large', 'dev.invalid'];
  put('/User/profiles/-py/extensions.json', ids.map(id => entry(id)));
  ids.forEach((id, i) => put('/extensions/' + id + '-1/package.json', { displayName: id, icon: paths[i] }));
  const { fs } = vscode.workspace as { fs: { readFile: (uri: string) => Promise<Buffer> } };
  const read = fs.readFile;
  const images: string[] = [];
  Object.assign(fs, {
    stat: async (uri: string) => ({ type: 1, size: uri.endsWith('large.png') ? 1_000_000 : png.length }),
    readFile: async (uri: string) => {
      if (!uri.endsWith('.png')) return read(uri);
      images.push(uri);
      return uri.endsWith('invalid.png') ? Buffer.from('not a PNG') : png;
    }
  });
  const { summary } = await previews.read(python);
  const expected = 'data:image/png;base64,' + png.toString('base64');
  assert.equal(summary?.extensions[0].icon, expected);
  assert.equal(summary?.groups.find(group => group.name === 'Python')?.icon, expected);
  assert.ok(summary?.extensions.slice(1).every(tool => !tool.icon));
  await previews.read(python);
  assert.deepEqual(images.sort(), ['/extensions/dev.invalid-1/invalid.png', '/extensions/dev.python-1/images/tool.png']);
});

test('preview uses the saved nested layout, filters missing tools and respects inherited settings and extensions', async () => {
  const { previews, defaults, python, shared, put } = previewFixture();
  put('/User/settings.json', { 'editor.fontSize': 12, 'editor.tabSize': 4 });
  shared.push('editor.fontSize');
  await previews.remember(defaults, [
    { name: 'Languages', extensions: [] },
    { name: 'Frontend', parent: 'Languages', extensions: ['dev.web', 'dev.missing'] }
  ]);
  const target = { ...python, defaultSettings: true, defaultExtensions: true, defaultLayout: true };
  const summary = (await previews.read(target)).summary!;
  assert.equal(summary.automatic, false);
  assert.equal(summary.folderCount, 2);
  assert.equal(summary.fontSize, 19);
  assert.equal(summary.tabSize, 4);
  assert.deepEqual(summary.groups.map(g => [g.name, g.ids]), [
    ['Languages › Frontend', ['dev.web']], ['Uncategorized', ['dev.shared']]
  ]);
});

test('unsafe paths and broken profile data never open unrelated files or fake an empty index', async () => {
  const { previews, python, reads, put, files, entry } = previewFixture();
  assert.equal((await previews.read({ ...python, id: '../other' })).summary, undefined);
  assert.equal(reads.length, 0);
  const index = '/User/profiles/-py/extensions.json';
  files.set(index, '{');
  assert.equal((await previews.read(python)).summary, undefined);
  put(index, [{ ...entry('dev.other'), relativeLocation: 'dev.other-1/../../private' }]);
  files.set('/User/profiles/-py/settings.json', 'invalid');
  const summary = (await previews.read(python)).summary!;
  assert.equal(summary.extensions[0].label, 'dev.other');
  assert.equal(summary.fontSize, undefined);
  assert(!reads.some(path => path.includes('private')));
  files.delete(index);
  assert.deepEqual((await previews.read(python)).summary?.extensions.map(t => t.id), ['dev.shared']);
});

test('profile commands use only verified entries, with the native picker for renamed or unreadable ones', async () => {
  const p = profile();
  const { actions, context } = await p.open();
  const command = 'workbench.profiles.actions.';
  const registry = {
    userDataProfiles: [{ location: 'py', name: 'Python', useDefaultFlags: { settings: true } }, { location: 'missing', name: 'Removed' }],
    profileAssociations: { workspaces: { 'file:///api': 'py' } }
  };
  Object.assign(vscode.commands, { getCommands: async () => [command + 'profileEntry.py'] });
  Object.assign(vscode.workspace, {
    workspaceFile: 'file:///api', getConfiguration: () => ({ get: () => 'Light Modern' }),
    fs: { readFile: async () => Buffer.from(JSON.stringify(registry)) }
  });
  try {
    const info = await profileInfo(context);
    assert.deepEqual(info.profiles, [{ id: 'py', name: 'Python', active: true, defaultSettings: true }]);
    assert.equal(info.theme, 'Light Modern');
    await actions.switchProfile(info.profiles[0]);
    registry.userDataProfiles[0].name = 'Backend';
    await actions.switchProfile(info.profiles[0]);
    Object.assign(vscode.workspace, { fs: { readFile: async () => Buffer.from('!') } });
    assert.deepEqual((await profileInfo(context)).profiles, []);
    await actions.switchProfile({ id: 'other.command', name: 'untrusted' });
    await actions.manageProfiles();
    await actions.createProfile();
    await actions.duplicateProfile();
    assert.deepEqual(p.calls, ['profileEntry.py', 'switchProfile', 'switchProfile', 'manageProfiles', 'createProfile',
      'createFromCurrentProfile'].map(id => [command + id]));
  } finally {
    Reflect.deleteProperty(vscode.workspace, 'workspaceFile');
  }
});

function settingsFixture() {
  const p = profile();
  const key = 'editor.tabSize';
  const defaults = new Map<string, unknown>([[key, 4], ['editor.fontSize', 14], ['editor.formatOnSave', false], ['workbench.colorTheme', 'Dark Modern']]);
  const global = new Map<string, unknown>();
  const update = mock.fn();
  const context = { globalStorageUri: { fsPath: globalStorage }, globalState: storage({ localProfile: { key: randomUUID() } }) } as unknown as ExtensionContext;
  Object.assign(vscode.workspace, { getConfiguration: () => ({
    inspect: (id: string) => defaults.has(id) ? { defaultValue: defaults.get(id), globalValue: global.get(id),
      workspaceValue: id === key ? 2 : undefined } : undefined,
    update
  }) });
  return { ...p, key, context, defaults, global, update, ...profileSettings(context) };
}

test('profile previews follow native settings and show the profile value under a workspace override', () => {
  const { key, read, global } = settingsFixture();
  const tab = () => read().settings.find(s => s.key === key);
  assert.deepEqual(tab(), { key, label: 'Tab size', value: 4, pinned: true, overridden: true });
  global.set(key, 6);
  assert.equal(tab()?.value, 6);
  assert.equal(read().settings.find(s => s.key === 'editor.formatOnSave')?.value, false);
  global.set(key, { private: 'secret' });
  assert.equal(tab(), undefined);
});

test('settings shortcuts open native editors without writing profile values', async () => {
  const { key, calls, handle, update } = settingsFixture();
  await handle({ action: 'open', key });
  await handle({ action: 'json' });
  assert.deepEqual(calls, [['workbench.action.openSettings', '@id:' + key], ['workbench.action.openSettingsJson']]);
  assert.equal(update.mock.callCount(), 0);
});

test('obsolete edit messages and forged keys cannot write settings, add pins or invoke commands', async () => {
  const { key, defaults, calls, handle, update, read } = settingsFixture();
  const secret = 'tools.token';
  defaults.set(secret, 'private value');
  const before = read();
  for (const message of [
    { action: 'edit', key, previous: 4, value: 6 },
    { action: 'font', step: 1 },
    { action: 'undo' },
    { action: 'constructor', key },
    { action: 'pin', key, pinned: 'false' },
    { action: 'pin', key: secret, pinned: true },
    { action: 'open', key: secret },
    { action: 'open', key: [key] }
  ]) await handle(message as never);
  assert.equal(update.mock.callCount(), 0);
  assert.deepEqual(read(), before);
  assert.deepEqual(calls, []);
});

test('profile pins survive reopening and custom shortcuts never expose extension values', async () => {
  const { context, key, manifests, calls, defaults, handle, read } = settingsFixture();
  const id = 'tools.interpreterPath';
  manifests.set('tools.py', { contributes: { configuration: [{ properties: { [id]: {}, [key]: {}, 'bad @id:key': {} } }] } });
  defaults.set(id, 'private value');
  Object.assign(vscode.window, { showQuickPick: async (items: string[]) => {
    assert.deepEqual(items, [id]);
    return id;
  } });
  await handle({ action: 'pin', key, pinned: false });
  await handle({ action: 'pick' });
  const reopened = profileSettings(context).read().settings;
  assert.equal(reopened.find(s => s.key === key)?.pinned, false);
  assert.deepEqual(reopened.find(s => s.key === id), { key: id, label: id, pinned: true });
  await handle({ action: 'open', key: id });
  await handle({ action: 'pin', key: id, pinned: false });
  await handle({ action: 'open', key: id });
  assert.deepEqual(calls, [['workbench.action.openSettings', '@id:' + id]]);
  assert.equal(read().settings.some(s => s.key === id), false);
  await handle({ action: 'pin', key, pinned: true });
  assert.equal(read().settings.find(s => s.key === key)?.pinned, true);
});

test('pin picker ignores cancelled, unexpected or unavailable settings', async () => {
  const { manifests, defaults, context, handle } = settingsFixture();
  manifests.set('tools.py', { contributes: { configuration: { properties: { 'tools.removed': {} } } } });
  defaults.set('tools.private', 'secret');
  for (const choice of [undefined, 'tools.removed', 'tools.private']) {
    Object.assign(vscode.window, { showQuickPick: async () => choice });
    await handle({ action: 'pick' });
  }
  assert.equal(context.globalState.get('pinnedSettings'), undefined);
});

test('sharing is opt-in and a second request cannot toggle it off', async () => {
  const p = profile();
  const { context } = await p.open();
  const id = context.extension.id;
  Object.assign(context, { extensionMode: vscode.ExtensionMode.Production });
  Object.assign(context.extension, { extensionUri: '/extensions/self' });
  let enabled = false;
  Object.assign(vscode.workspace, { fs: { readFile: async () => Buffer.from(JSON.stringify([
    { identifier: { id }, metadata: { isApplicationScoped: enabled } }
  ])) } });
  const toggle = 'workbench.extensions.action.toggleApplyToAllProfiles';
  Object.assign(vscode.commands, { getCommands: async () => [toggle], executeCommand: async (...args: unknown[]) => {
    p.calls.push(args);
    if (args[0] === toggle) enabled = !enabled;
  } });
  await switchProfile(context);
  assert.deepEqual(p.calls, []);
  Object.assign(vscode.window, { showInformationMessage: async () => 'Use in All Profiles' });
  await switchProfile(context);
  assert.equal(await applyToAllProfiles(context), true);
  assert.equal(enabled, true);
  assert.deepEqual(p.calls, [[toggle, id, { location: '/extensions/self' }], ['workbench.profiles.actions.switchProfile']]);
  Object.assign(vscode.workspace, { fs: { readFile: async () => { throw new Error('no index'); } } });
  assert.equal(await applyToAllProfiles(context), false);
  assert.equal(enabled, true);
  assert.deepEqual(p.calls.at(-1), ['extension.open', id]);
});

test('folder edits scan tools for validation and refresh only, including icon permissions', async () => {
  const p = profile();
  p.manifests.set('tools.py', { icon: 'python.png' });
  const a = await p.open();
  p.scan.mock.resetCalls();
  p.inputs.push('Server', 'tools.py');
  await a.actions.rename(folder('Backend'));
  assert.equal(p.scan.mock.callCount(), 1);
  await a.actions.addId(folder('Web'));
  assert.equal(p.scan.mock.callCount(), 3);
  assert.deepEqual(a.snapshot().iconRoots, ['/fixture/tools.py']);
  assert.deepEqual(p.shared.library.folders[1].extensions, ['tools.web', 'tools.py']);
});

test('organizing only merges checked suggestions and preserves hidden tools, subfolders, presets and selection', async () => {
  const p = profile();
  const { library } = p.shared;
  library.folders[0].extensions.push('tools.hidden');
  Object.assign(library.folders[0], { parent: 'Web', icon: 'Python' });
  library.presets.push({ name: 'Both', folders: ['Web', 'Backend'] });
  p.inventory.add('tools.child').add('tools.comments').add('tools.extra');
  p.manifests.set('tools.child', { extensionDependencies: ['TOOLS.PY'] });
  p.manifests.set('tools.comments', { categories: [null, 'Formatters'] });
  p.manifests.set('tools.extra', { contributes: { languages: [null, { id: 'rust' }] } });
  const a = await p.open({ ids: ['folder:Backend'], paused: [] });
  const before = a.snapshot().saved;
  await a.actions.organize();
  assert.deepEqual(p.shared.library, library);
  type Item = { id: string; description: string; picked: boolean };
  let items: Item[] = [];
  Object.assign(vscode.window, { showQuickPick: (choices: Item[]) => {
    items = choices;
    return choices.filter(item => item.id !== 'tools.extra');
  } });
  await a.actions.organize();
  assert.deepEqual(items.map(i => i.description), ['→ Comments (new)', '→ Rust (new)', '→ Web › Backend']);
  assert.ok(items.every(i => i.picked));
  before.folders[0].extensions.push('tools.child');
  assert.deepEqual(p.shared.library.folders.slice(0, 2), before.folders);
  assert.deepEqual(p.shared.library.folders[2].extensions, ['tools.comments']);
  assert.equal(p.shared.library.folders.length, 3);
  assert.deepEqual(p.shared.library.presets, before.presets);
  assert.deepEqual(a.snapshot().names, ['Backend']);
  assert.deepEqual(p.calls, []);
});

test('Organize groups only approved web folders and leaves assignments, IDs, presets and selections intact', async () => {
  const p = profile();
  p.inventory.add('tools.ts').add('tools.js').add('tools.react').add('tools.html');
  p.shared.library.folders.push(
    { name: 'TypeScript', id: 'ts', icon: 'Vue', extensions: ['tools.ts', 'tools.hidden'] },
    { name: 'JavaScript', id: 'js', extensions: ['tools.js'] },
    { name: 'React', extensions: ['tools.react'] },
    { name: 'HTML', parent: 'Web', extensions: ['tools.html'] }
  );
  p.shared.library.presets.push({ name: 'UI', folders: ['TypeScript', 'React'] });
  const original = structuredClone(p.shared.library);
  const a = await p.open({ ids: ['ts'], paused: [] });
  await a.actions.organize({ group: true });
  assert.deepEqual(p.shared.library, original);
  const [[group], submit] = a.showGroup.mock.calls[0].arguments;
  assert.deepEqual(group.children.map(f => f.name), ['JavaScript', 'TypeScript', 'React']);
  assert.deepEqual(group.children[1].extensions, ['tools.ts']);
  await submit(['JavaScript', 'TypeScript']);
  const parent = p.shared.library.folders.find(f => f.name === 'Web Development')!;
  assert.ok(parent.id);
  assert.deepEqual(parent.extensions, []);
  assert.deepEqual(a.snapshot().names, ['TypeScript']);
  assert.deepEqual(p.shared.library.folders.find(f => f.id === 'ts'), { ...original.folders[2], parent: parent.name });
  assert.equal(p.shared.library.folders.find(f => f.name === 'React')?.parent, undefined);
  assert.equal(p.shared.library.folders.find(f => f.name === 'HTML')?.parent, 'Web');
  assert.deepEqual(p.shared.library.presets, original.presets);
  await a.actions.organize({ group: true });
  await a.showGroup.mock.calls[1].arguments[1](['React', 'JavaScript']);
  assert.equal(p.shared.library.folders.find(f => f.id === 'ts')?.parent, undefined);
  assert.equal(p.shared.library.folders.find(f => f.name === 'React')?.parent, parent.name);
  assert.equal(p.shared.library.folders.find(f => f.name === parent.name)?.id, parent.id);
  assert.deepEqual(p.calls, []);
});

test('a busy grouping review stays open for retry and Cancel invalidates it', async () => {
  const p = profile();
  p.inventory.add('tools.js').add('tools.ts');
  p.shared.library.folders.push({ name: 'JavaScript', extensions: ['tools.js'] }, { name: 'TypeScript', extensions: ['tools.ts'] });
  const a = await p.open();
  Object.assign(vscode.workspace, { onDidChangeConfiguration() {} });
  Object.assign(vscode.window, {
    registerWebviewViewProvider() {}, onDidChangeActiveColorTheme() {}, createStatusBarItem: () => ({ show() {} })
  });
  const sidebar = view.createView(a.context, a.snapshot, a);
  a.showGroup.mock.mockImplementation(sidebar.showGroup);
  const messages: { type: string; token: string }[] = [];
  let send!: (message: SidebarMessage) => Promise<void>;
  sidebar.resolveWebviewView({
    visible: true, onDidDispose() {}, webview: {
      asWebviewUri: (uri: string) => uri,
      postMessage: async (message: typeof messages[number]) => messages.push(message),
      onDidReceiveMessage(listener: typeof send) { send = listener; }
    }
  } as unknown as WebviewView);
  await a.actions.organize({ group: true });
  const submit = { type: 'group' as const, token: messages[0].token, names: ['JavaScript', 'TypeScript'] };
  p.prompts.push(async () => { await send(submit); return 'Cancel'; });
  await assert.rejects(a.cli('install', 'new.tool'), /cancelled/);
  assert.match(p.messages.at(-1)!, /try grouping again/);
  assert.equal(messages.length, 1);
  await send(submit);
  assert.deepEqual(messages[1], { type: 'groupClosed', token: submit.token });
  assert.ok(a.snapshot().names.includes('Web Development'));
  await a.actions.organize({ group: true });
  const token = messages[2].token;
  await send({ type: 'group', token });
  await send({ ...submit, token });
  assert.equal(messages.length, 3);
});

test('an invalid or outdated grouping review never moves folders', async () => {
  const p = profile();
  p.inventory.add('tools.js').add('tools.ts');
  p.shared.library.folders.push({ name: 'JavaScript', extensions: ['tools.js'] }, { name: 'TypeScript', extensions: ['tools.ts'] });
  const a = await p.open();
  const before = structuredClone(p.shared.library);
  await a.actions.organize({ group: true });
  const [, submit] = a.showGroup.mock.calls[0].arguments;
  await submit(['JavaScript', 'JavaScript']);
  await submit(['JavaScript', 'Web']);
  assert.deepEqual(p.shared.library, before);
  p.inventory.delete('tools.ts');
  await submit(['JavaScript', 'TypeScript']);
  assert.deepEqual(p.shared.library, before);
  assert.match(p.messages.at(-1)!, /changed/);
});

test('group choices preserve other suggestions saved while the layout was being written', async () => {
  const p = profile();
  p.shared.library.folders[0].name = 'Python';
  p.shared.library.folders[1].name = 'CSV';
  const a = await p.open();
  await a.actions.organize({ group: true });
  const [, submit] = a.showGroup.mock.calls[0].arguments;
  const update = a.context.globalState.update;
  Object.assign(a.context.globalState, { update: async (key: string, value: unknown) => {
    await update(key, value);
    if (key === 'library') await update('suggestionChoices', { 'DevOps/nix': false });
  } });
  await submit(['Python', 'CSV']);
  assert.deepEqual(a.context.globalState.get('suggestionChoices'), {
    'DevOps/nix': false, 'Python & Notebooks/python': true, 'Python & Notebooks/csv': true
  });
});

test('optional pairs are offered for review and only grouped after an explicit choice', async () => {
  const p = profile();
  p.shared.library.folders = [];
  for (const name of ['Python', 'CSV', 'Docker', 'Nix']) {
    const id = 'tools.' + name.toLowerCase();
    p.inventory.add(id);
    p.manifests.set(id, { keywords: [name] });
    p.shared.library.folders.push({ name, extensions: [id] });
  }
  const a = await p.open();
  p.prompts.push(async () => 'Replace All Folders', async () => 'Replace All Folders');
  await a.actions.autoCreate();
  assert.ok(p.shared.library.folders.every(f => !f.parent));
  await a.actions.organize({ group: true });
  const [groups, submit] = a.showGroup.mock.calls[0].arguments;
  assert.deepEqual(groups.map(g => g.name), ['Python & Notebooks', 'DevOps']);
  assert.ok(groups.flatMap(g => g.children).every(f => !f.picked));
  await submit(['Python', 'CSV']);
  await a.actions.autoCreate();
  const parent = (name: string) => p.shared.library.folders.find(f => f.name === name)!.parent;
  assert.equal(parent('Python'), 'Python & Notebooks');
  assert.equal(parent('CSV'), 'Python & Notebooks');
  assert.equal(parent('Docker'), undefined);
  assert.equal(parent('Nix'), undefined);
});

test('group review remembers skipped and optional matches across reloads and confirmed rebuilds', async () => {
  const p = profile();
  const names = ['Python', 'Jupyter', 'CSV', 'Docker', 'GitHub Actions', 'Nix', 'Markdown', 'LaTeX'];
  for (const name of names) {
    const id = 'tools.' + name.toLowerCase().replace(' ', '-');
    p.inventory.add(id);
    p.manifests.set(id, { keywords: [name] });
    p.shared.library.folders.push({ name, extensions: [id] });
  }
  const a = await p.open();
  const before = structuredClone(p.shared.library);
  await a.actions.organize({ group: true });
  const [groups, submit] = a.showGroup.mock.calls[0].arguments;
  assert.deepEqual(groups.map(g => g.name), ['Python & Notebooks', 'DevOps', 'Writing']);
  assert.deepEqual(groups.flatMap(g => g.children.filter(c => !c.picked).map(c => c.name)), ['CSV', 'Nix']);
  await submit(['Python', 'Jupyter', 'CSV', 'Docker']);
  assert.deepEqual(p.shared.library, before);
  assert.equal('suggestionChoices' in p.shared, false);
  const selected = names.slice(0, 5);
  await submit(selected);
  const b = await p.open();
  await b.actions.organize({ group: true });
  const [again, retry] = b.showGroup.mock.calls[0].arguments;
  assert.deepEqual(again.flatMap(g => g.children.filter(c => c.skipped).map(c => c.name)), ['Markdown', 'LaTeX']);
  assert.deepEqual(again.flatMap(g => g.children.filter(c => c.picked).map(c => c.name)), selected);
  const parent = (name: string) => p.shared.library.folders.find(f => f.name === name)!.parent;
  assert.equal(parent('CSV'), 'Python & Notebooks');
  assert.equal(parent('Nix'), undefined);
  assert.equal(parent('LaTeX'), undefined);
  p.prompts.push(async () => 'Replace All Folders');
  await b.actions.autoCreate();
  assert.equal(parent('CSV'), 'Python & Notebooks');
  assert.equal(parent('LaTeX'), undefined);
  await retry(names);
  assert.equal(parent('LaTeX'), undefined, 'a review from before the rebuild is stale');
  await b.actions.organize({ group: true });
  await b.showGroup.mock.calls[1].arguments[1](names);
  assert.equal(parent('Nix'), 'DevOps');
  assert.equal(parent('Markdown'), 'Writing');
});

test('older category names are corrected only after approval and preserve IDs, icons and presets', async () => {
  const p = profile();
  p.inventory.add('aaron-bond.better-comments').add('tools.material').add('tools.prettier');
  p.manifests.set('tools.material', { contributes: { iconThemes: [{ id: 'material' }] }, keywords: ['theme'] });
  p.shared.library.folders.push(
    { name: 'Formatters', extensions: ['aaron-bond.better-comments'], icon: 'Rust', id: 'comments' },
    { name: 'Themes', extensions: ['tools.material'] }, { name: 'Prettier', extensions: ['tools.prettier'] }
  );
  p.shared.library.presets.push({ name: 'Editing', folders: ['Formatters', 'Themes'] });
  const a = await p.open({ ids: ['comments'], paused: [] });
  await a.actions.organize({ group: true });
  const [[group], submit] = a.showGroup.mock.calls[0].arguments;
  assert.equal(group.name, 'Editor Tools');
  assert.deepEqual(group.children.map(c => c.renameTo), [undefined, 'Icon Themes', 'Comments']);
  assert.deepEqual(a.snapshot().names, ['Formatters']);
  await submit(group.children.map(c => c.name));
  assert.deepEqual(a.snapshot().names, ['Comments']);
  assert.equal(p.shared.library.folders.find(f => f.id === 'comments')?.icon, 'Rust');
  assert.deepEqual(p.shared.library.presets[0].folders, ['Comments', 'Icon Themes']);
  assert.deepEqual(p.calls, []);
});

test('theme contributions win over language keywords and unavailable members prevent category changes', async () => {
  const p = profile();
  for (const key of ['themes', 'iconThemes', 'productIconThemes']) {
    const id = 'tools.' + key.toLowerCase();
    p.inventory.add(id);
    p.manifests.set(id, { contributes: { [key]: [{}] }, keywords: ['python'] });
  }
  p.inventory.add('tools.prettier');
  p.shared.library.folders.push({ name: 'Themes', extensions: ['tools.iconthemes', 'tools.missing'] },
    { name: 'Prettier', extensions: ['tools.prettier'] });
  const a = await p.open();
  await a.actions.organize({ group: true });
  assert.ok(a.showGroup.mock.calls[0].arguments[0][0].children.every(f => !f.renameTo));
  p.prompts.push(async () => 'Replace All Folders');
  await a.actions.autoCreate();
  assert.deepEqual(p.shared.library.folders.filter(f => f.parent === 'Appearance').map(f => f.name),
    ['Color Themes', 'Icon Themes', 'Product Icons']);
});

test('skipping an unassigned suggestion survives reload and can be reviewed again', async () => {
  const p = profile();
  p.inventory.add('tools.rust');
  const a = await p.open();
  Object.assign(vscode.window, { showQuickPick: () => [] });
  await a.actions.organize();
  const b = await p.open();
  const pick = mock.fn((items: unknown[]) => items);
  Object.assign(vscode.window, { showQuickPick: pick });
  await b.actions.organize();
  assert.equal(pick.mock.callCount(), 0);
  assert.match(p.messages.at(-1)!, /skipped/);
  Object.assign(vscode.window, { showInformationMessage: async () => 'Review skipped' });
  await b.actions.organize();
  assert.equal(p.shared.library.folders.at(-1)?.name, 'Rust');
});

test('a rejected destination does not hide a different suggestion for the same extension', async () => {
  const p = profile();
  p.inventory.add('tools.helper');
  p.manifests.set('tools.helper', { keywords: ['rust'] });
  const a = await p.open();
  Object.assign(vscode.window, { showQuickPick: () => [] });
  await a.actions.organize();
  p.prompts.push(async () => 'Replace All Folders');
  await a.actions.autoCreate();
  assert.ok(!p.shared.library.folders.some(f => f.extensions.includes('tools.helper')));
  p.manifests.set('tools.helper', { keywords: ['java'] });
  Object.assign(vscode.window, { showQuickPick: (items: unknown[]) => items });
  await a.actions.organize();
  assert.deepEqual(p.shared.library.folders.find(f => f.name === 'Java')?.extensions, ['tools.helper']);
});

test('a fresh profile groups web folders locally and Auto-create previews changes before replacing a layout', async () => {
  const p = profile();
  p.inventory.add('tools.ts').add('tools.react');
  const a = await p.open({ ids: ['folder:Web'], paused: [] });
  const before = structuredClone(p.shared.library);
  let replace = false;
  let detail = '';
  Object.assign(vscode.window, { showWarningMessage: async (_: string, options: { detail: string }) => {
    detail = options.detail;
    return replace ? 'Replace All Folders' : undefined;
  } });
  await a.actions.autoCreate();
  assert.match(detail, /Web Development \(2\) › TypeScript \(1\) · React \(1\)/);
  assert.match(detail, /Uncategorized \(1\)/);
  assert.deepEqual(p.shared.library, before);
  assert.deepEqual(a.snapshot().names, ['Web']);
  replace = true;
  await a.actions.autoCreate();
  assert.deepEqual(a.snapshot().names, ['Web Development', 'TypeScript', 'React', 'Python']);
  assert.equal(a.snapshot().stale, false);
  const nested = (library: Library) => library.folders.filter(f => f.parent === 'Web Development').map(f => f.name);
  assert.deepEqual(nested(p.shared.library), ['TypeScript', 'React']);
  const fresh = profile();
  Reflect.deleteProperty(fresh.shared, 'library');
  fresh.inventory.add('tools.ts').add('tools.react');
  assert.deepEqual(nested((await fresh.open()).snapshot().library), ['TypeScript', 'React']);
  assert.equal(fresh.shared.library, undefined);
});

test('Auto-create keeps checks and Undo in other workspaces sharing the profile', async () => {
  const p = profile();
  p.inventory.add('tools.rust');
  p.shared.library.folders = [
    { id: 'py', name: 'Python', extensions: ['tools.py'] },
    { id: 'rs', name: 'Rust', extensions: ['tools.rust'] }
  ];
  const a = await p.open({ ids: ['rs'], paused: [] });
  const b = await p.open({ ids: ['py'], previous: ['rs'], paused: [] });
  p.prompts.push(async () => 'Replace All Folders');
  await a.actions.autoCreate();
  assert.deepEqual(a.snapshot().names, ['Python', 'Rust']);
  assert.deepEqual(b.snapshot().names, ['Python']);
  assert.match((await b.cli('undo', '--dry-run')).text, /Checked: Rust/);
});

// The notification's callback saves asynchronously after activation or refresh has returned.
function acceptSuggestions(messages: string[]) {
  let pending: Promise<unknown>;
  Object.assign(vscode.window, { showInformationMessage(message: string, action: string) {
    messages.push(message);
    return { then(accept: (action: string) => Promise<unknown>) { pending = Promise.resolve(action).then(accept); } };
  } });
  return () => pending;
}

test('a suggestion is offered once per new ID and requires consent, including after a reload', async () => {
  const p = profile();
  p.inventory.add('tools.rust');
  const a = await p.open();
  assert.deepEqual(p.messages, []);
  p.inventory.add('tools.python');
  await a.refresh();
  p.inventory.delete('tools.python');
  await a.refresh();
  p.inventory.add('tools.python');
  await a.refresh();
  assert.deepEqual(p.messages, [source + 'Add tools.python to Python?']);
  assert.equal(p.shared.library.folders.length, 2);
  p.inventory.add('tools.docker');
  const saved = acceptSuggestions(p.messages);
  await p.open();
  await saved();
  assert.equal(p.messages.at(-1), source + 'Add tools.docker to Docker?');
  assert.deepEqual(p.shared.library.folders.at(-1)?.extensions, ['tools.docker']);
  assert.deepEqual(p.calls, []);
});

test('install suggestions show the existing group path and respect exclusions and optional folders', async () => {
  const p = profile();
  p.inventory.add('tools.java').add('tools.maven').add('tools.docker').add('tools.github-actions');
  p.shared.library.folders.push(
    { name: 'JVM Development', extensions: [] },
    { name: 'Java', parent: 'JVM Development', extensions: ['tools.java'] },
    { name: 'Maven', parent: 'JVM Development', extensions: ['tools.maven'] },
    { name: 'DevOps', extensions: [] },
    { name: 'Docker', parent: 'DevOps', extensions: ['tools.docker'] },
    { name: 'GitHub Actions', parent: 'DevOps', extensions: ['tools.github-actions'] }
  );
  Object.assign(p.shared, { suggestionChoices: { 'DevOps/kubernetes': false } });
  const a = await p.open();
  const saved = acceptSuggestions(p.messages);
  for (const id of ['tools.gradle', 'tools.nix', 'tools.kubernetes']) {
    p.inventory.add(id);
    await a.refresh();
    await saved();
  }
  assert.deepEqual(p.messages, [
    source + 'Add tools.gradle to JVM Development › Gradle?', source + 'Add tools.nix to Nix?', source + 'Add tools.kubernetes to Kubernetes?'
  ]);
  assert.deepEqual(p.shared.library.folders.slice(-3).map(f => f.parent), ['JVM Development', undefined, undefined]);
});

test('batch notifications cover only new unassigned tools and reject stale selections', async () => {
  const p = profile();
  p.inventory.add('tools.rust');
  p.shared.library.folders[0].extensions.push('tools.python');
  const a = await p.open();
  const before = structuredClone(p.shared.library);
  let ids: string[] = [];
  Object.assign(vscode.window, {
    showInformationMessage: async (message: string, action: string) => { p.messages.push(message); return action; },
    showQuickPick: (choices: { id: string }[]) => {
      ids = choices.map(i => i.id);
      p.inventory.delete('tools.docker');
      return choices;
    }
  });
  p.inventory.add('tools.python').add('tools.docker').add('tools.react');
  await a.refresh();
  assert.deepEqual(ids, ['tools.docker', 'tools.react']);
  assert.equal(p.messages[0], source + 'Found destinations for 2 new extensions.');
  assert.match(p.messages.at(-1)!, /extension changed/);
  assert.deepEqual(p.shared.library, before);
});

test('accepting a suggestion during another command explains how to retry', async () => {
  const p = profile();
  const a = await p.open();
  Object.assign(vscode.window, {
    showInformationMessage: async (message: string, action?: string) => { p.messages.push(message); return action; },
    showInputBox: async () => {
      p.inventory.add('tools.python');
      await a.refresh();
    }
  });
  await a.actions.create();
  assert.match(p.messages.at(-1)!, /Organize/);
  Object.assign(vscode.window, { showQuickPick: (items: unknown[]) => items });
  await a.actions.organize();
  assert.deepEqual(p.shared.library.folders.at(-1)?.extensions, ['tools.python']);
});

test('sorting stays in the profile, follows availability and preserves the library and workspace', async () => {
  const p = profile();
  p.shared.library.folders[0].extensions.push('tools.hidden');
  p.inventory.delete('tools.py');
  const before = structuredClone(p.shared.library);
  const selection = { ids: ['folder:Web'], paused: [] };
  const a = await p.open(selection);
  const display = () => pickers.folderChoices(a.snapshot()).map(f => f.label);
  let order = 'most';
  Object.assign(vscode.window, { showQuickPick: (items: { order: string }[]) => items.find(i => i.order === order) });
  await a.actions.sort();
  assert.deepEqual(display(), ['Web', 'Backend']);
  assert.equal((await p.open()).snapshot().order, 'most');
  p.inventory.add('tools.py');
  assert.deepEqual(display(), ['Backend', 'Web']);
  order = 'original';
  await a.actions.sort();
  assert.equal(a.snapshot().order, 'original');
  assert.deepEqual(p.shared.library, before);
  assert.deepEqual(readSelection(a.context), selection);
  assert.deepEqual(p.calls, []);
});

test('folder icons follow renames, reset to automatic and reject stale or invalid changes', async () => {
  const p = profile();
  const a = await p.open();
  await a.actions.changeIcon(folder('Backend'));
  assert.equal(a.showIcons.mock.calls[0].arguments[0].name, 'Backend');
  const id = a.snapshot().saved.folders[0].id!;
  await a.setIcon(id, 'Jupyter');
  p.inputs.push('Server');
  await a.actions.rename(folder('Backend'));
  await a.setIcon(id, 'TypeScript');
  assert.match(p.messages.at(-1)!, /changed in another window/);
  await a.setIcon(id, 'file:///private.png', 'Jupyter');
  assert.match(p.messages.at(-1)!, /Invalid folder icon/);
  assert.equal(a.snapshot().library.folders[0].icon, 'Jupyter');
  await a.setIcon(id, undefined, 'Jupyter');
  assert.equal(a.snapshot().library.folders[0].icon, undefined);
  assert.equal(a.state.selection, undefined);
});

test('a stale delete cannot overwrite a folder created in a second window', async () => {
  const p = profile();
  const a = await p.open(), b = await p.open();
  p.prompts.push(async () => {
    p.inputs.push('Rust');
    await b.actions.create();
    return 'Delete';
  });
  await a.actions.delete(folder('Web'));
  assert.deepEqual(p.shared.library.folders.map(f => f.name), ['Backend', 'Web', 'Rust']);
  assert.match(p.messages.at(-1)!, /changed/);
});

test('dropping tools or folders back in place keeps the starter layout local', async () => {
  const p = profile();
  Reflect.deleteProperty(p.shared, 'library');
  p.inventory.add('tools.jupyter');
  const a = await p.open();
  const [parent, python] = a.snapshot().saved.folders;
  const tool = { extensionId: 'tools.py', folderId: python.id };
  await a.move([tool], python.id);
  await a.moveFolders([parent.id!]);
  await a.moveFolders([python.id!], parent.id);
  assert.equal(p.shared.library, undefined);
  assert.deepEqual(p.messages, []);
  await a.move([tool, { extensionId: 'tools.web' }], python.id);
  assert.deepEqual(a.context.globalState.get<Library>('library')?.folders[1].extensions, ['tools.py', 'tools.web']);
});

test('a drag cannot recreate an assignment removed by another window', async () => {
  const p = profile();
  const a = await p.open(), b = await p.open();
  await b.actions.remove({ folder: 'Backend', extensionId: 'tools.py' });
  await a.move([{ folderId: 'folder:Backend', extensionId: 'tools.py' }], 'folder:Web');
  assert.deepEqual(p.shared.library.folders.map(f => f.extensions), [[], ['tools.web']]);
  assert.match(p.messages.at(-1)!, /moved/);
});

test('bulk delete confirms once, lifts surviving descendants and keeps unrelated folders and extensions', async () => {
  const p = profile();
  p.shared.library.folders.push(
    { name: 'Unit', extensions: ['tools.web'], parent: 'Tests', icon: 'Testing' },
    { name: 'Tests', extensions: [], parent: 'Backend' },
    { name: 'Parent', extensions: [] }
  );
  p.shared.library.folders[0].parent = 'Parent';
  p.shared.library.presets.push({ name: 'Set', folders: ['Web', 'Backend'] }, { name: 'Gone', folders: ['Tests'] });
  const a = await p.open({ names: ['Web'], paused: [] });
  const original = structuredClone(p.shared.library);
  const group = { folderIds: ['folder:Tests', 'folder:Backend'] };
  p.prompts.push(async () => 'Cancel', async () => 'Delete');
  await a.actions.deleteFolders(group);
  assert.deepEqual(p.shared.library, original);
  await a.actions.deleteFolders(group);
  assert.deepEqual(p.shared.library.folders.map(f => f.name), ['Web', 'Unit', 'Parent']);
  assert.equal(p.shared.library.folders[1].parent, 'Parent');
  assert.equal(p.shared.library.folders[1].icon, 'Testing');
  assert.deepEqual(p.shared.library.presets, [{ name: 'Set', folders: ['Web'] }]);
  assert.deepEqual(a.snapshot().names, ['Web']);
  assert.equal(a.snapshot().installed.size, 2);
  assert.deepEqual(p.calls, []);
});

test('bulk delete rejects partial or stale selections and the picker can delete all folders', async () => {
  const p = profile();
  const a = await p.open(), b = await p.open();
  const before = structuredClone(p.shared.library);
  const folderIds = ['folder:Backend', 'folder:Web'];
  await a.actions.deleteFolders({ folderIds: ['folder:Backend', 'missing'] });
  assert.deepEqual(p.shared.library, before);
  p.prompts.push(async () => {
    p.inputs.push('Added');
    await b.actions.create();
    return 'Delete';
  });
  await a.actions.deleteFolders({ folderIds });
  assert.equal(p.shared.library.folders.length, 3);
  assert.match(p.messages.at(-1)!, /changed/);
  Object.assign(vscode.window, { showQuickPick: (items: unknown[]) => items });
  p.prompts.push(async () => 'Delete');
  await a.actions.deleteFolders();
  assert.deepEqual(a.snapshot().library.folders, []);
  assert.equal(a.snapshot().installed.size, 2);
  assert.deepEqual(p.calls, []);
});

test('automatic folders prefer the matching extension logo over companions and respect manual icons', async () => {
  const p = profile();
  const folder = p.shared.library.folders[0];
  folder.name = 'Python';
  p.manifests.set('tools.py', { displayName: 'Pylance', keywords: ['python'], icon: 'companion.png' });
  p.inventory.add('ms-python.python');
  p.manifests.set('ms-python.python', { displayName: 'Python', icon: 'images/python.png' });
  folder.extensions.push('ms-python.python');
  const a = await p.open();
  const webview = { asWebviewUri: (uri: string) => uri } as unknown as WebviewView['webview'];
  const logo = () => rows(a.context, a.snapshot(), webview).find(row => row.label === 'Python')!.icon;
  assert.equal(logo(), '/fixture/ms-python.python/images/python.png');
  folder.icon = 'Rust';
  assert.match(logo(), /webview\/assets\/rust.svg$/);
  delete folder.icon;
  p.inventory.delete('ms-python.python');
  assert.equal(logo(), '/fixture/tools.py/companion.png');
  p.manifests.set('tools.py', {});
  assert.match(logo(), /webview\/assets\/python.svg$/);
});

test('extension rows and matching folders keep the installed icon while paused', async () => {
  const p = profile();
  p.inventory.add('vendor.qml');
  p.manifests.set('vendor.qml', { icon: 'images/icon.png' });
  p.shared.library.folders.push({ name: 'Qml', extensions: ['vendor.qml'] });
  const a = await p.open();
  const image = '/fixture/vendor.qml/images/icon.png';
  const webview = { asWebviewUri: (uri: string) => uri } as unknown as WebviewView['webview'];
  const row = () => rows(a.context, a.snapshot(), webview).find(item => 'extensionId' in item && item.extensionId === 'vendor.qml')!;
  assert.equal(row().icon, image);
  await writeSelection(a.context, { ids: ['folder:Backend', 'folder:Web'], paused: [a.snapshot().installed.get('vendor.qml')!] });
  p.inventory.delete('vendor.qml');
  assert.equal(row().description, 'Paused');
  assert.equal(row().icon, image);
  assert.deepEqual(a.snapshot().iconRoots, ['/fixture/vendor.qml']);
  let options: { label: string; iconPath: string }[] = [];
  Object.assign(vscode.window, { showQuickPick: (items: typeof options) => { options = items; } });
  await pickers.pick(a.context, a.snapshot());
  assert.equal(options.find(item => item.label === 'Qml')?.iconPath, image);
  p.manifests.set('vendor.qml', { icon: 'new.png' });
  p.inventory.add('vendor.qml');
  assert.equal(row().icon, '/fixture/vendor.qml/new.png');
  assert.equal(row().description, 'Enabled');
});

test('the sidebar ignores unknown folders, hidden settings actions and messages from a replaced panel', async () => {
  const p = profile();
  const a = await p.open();
  Object.assign(vscode.workspace, { onDidChangeConfiguration() {}, getConfiguration: () => ({ get() {}, inspect() {} }) });
  Object.assign(vscode.window, {
    registerWebviewViewProvider() {}, onDidChangeActiveColorTheme() {},
    createStatusBarItem: () => ({ show() {} })
  });
  const sidebar = view.createView(a.context, a.snapshot, a);
  function openPanel() {
    let send!: (message: SidebarMessage) => Promise<void>;
    let dispose!: () => void;
    const panel = {
      visible: true,
      onDidDispose(listener: typeof dispose) { dispose = listener; },
      webview: {
        asWebviewUri: (uri: string) => uri, postMessage: async () => true,
        onDidReceiveMessage(listener: typeof send) { send = listener; }
      }
    };
    sidebar.resolveWebviewView(panel as unknown as WebviewView);
    sidebar.refresh();
    return { send, dispose, panel };
  }
  const old = openPanel();
  const current = openPanel();
  old.dispose();
  const ids = ['folder:Web'];
  await old.send({ type: 'apply', ids });
  await current.send({ type: 'deleteFolders', ids: [...ids, 'folder:Missing'] });
  await current.send({ type: 'apply', ids });
  assert.deepEqual(p.calls, [['extensionFolders.switch', { folderIds: ids }]]);
  const json = { type: 'settings', action: 'json' } as const;
  await current.send(json);
  await current.send({ type: 'profiles', settings: true });
  await old.send(json);
  current.panel.visible = false;
  await current.send(json);
  assert.equal(p.calls.length, 1);
  current.panel.visible = true;
  await current.send(json);
  assert.deepEqual(p.calls[1], ['workbench.action.openSettingsJson']);
  assert.deepEqual(p.messages, []);
});

test('uninstall identifies all-profile extensions and rechecks their scope before removing anything', async t => {
  const p = profile();
  const a = await p.open();
  Object.assign(a.context, { extensionUri: '/extensions/self' });
  const current = new Set(['TOOLS.WEB']);
  const old = Reflect.get(vscode.workspace, 'fs');
  t.after(() => { Object.assign(vscode.workspace, { fs: old }); });
  Object.assign(vscode.workspace, { fs: { readFile: async (path: string) => {
    assert.equal(path, '/extensions/extensions.json');
    return Buffer.from(JSON.stringify([...current].map(id => ({ identifier: { id }, metadata: { isApplicationScoped: true } }))));
  } } });
  const warning = mock.fn<(message: string, options: { detail: string }) => Promise<string>>(async () => {
    if (current.size) current.clear();
    else current.add('TOOLS.WEB');
    return 'Uninstall';
  });
  Object.assign(vscode.window, { showWarningMessage: warning });
  await a.actions.uninstall(folder('Web'));
  assert.match(warning.mock.calls[0].arguments[1].detail, /ALL VS Code profiles\ntools.web/);
  await a.actions.uninstall(folder('Web'));
  assert.match(warning.mock.calls[1].arguments[1].detail, /this profile and any profiles/);
  assert.deepEqual(p.calls, []);
  assert.match(p.messages.at(-1)!, /Nothing was removed/);
});

test('uninstall removes dependents before a nested pack and does not remove its members twice', async () => {
  const p = profile();
  p.inventory.add('tools.pack');
  p.inventory.add('tools.nested');
  p.inventory.add('tools.app');
  p.shared.library.folders[0].extensions = ['tools.pack', 'tools.nested', 'tools.py', 'tools.app'];
  p.manifests.set('tools.pack', { extensionPack: ['tools.nested'] });
  p.manifests.set('tools.nested', { extensionPack: ['tools.py'] });
  p.manifests.set('tools.app', { extensionDependencies: ['tools.py'] });
  const a = await p.open();
  p.prompts.push(async () => 'Uninstall');
  await a.actions.uninstall(folder('Backend'));
  assert.deepEqual(p.calls.map(call => call[1]), ['tools.app', 'tools.pack']);
  assert.deepEqual([...a.snapshot().installed.keys()], ['tools.web']);
});

test('a busy sidebar explains why an edit could not be applied', async () => {
  const p = profile();
  const a = await p.open();
  p.prompts.push(async () => {
    await a.actions.create();
    await a.moveFolders(['folder:Web'], 'folder:Backend');
    return 'Cancel';
  });
  await a.actions.uninstall(folder('Web'));
  assert.deepEqual(p.messages, Array(2).fill(source + 'Finish the current action and try again.'));
  assert.equal(p.shared.library.folders[1].parent, undefined);
});

test('uninstall stops if another window shared a tool while the preview was open', async () => {
  const p = profile();
  const a = await p.open(), b = await p.open();
  p.prompts.push(async () => {
    p.inputs.push('tools.web');
    await b.actions.addId(folder('Backend'));
    return 'Uninstall';
  });
  await a.actions.uninstall(folder('Web'));
  assert.deepEqual(p.shared.library.folders[0].extensions, ['tools.py', 'tools.web']);
  assert.deepEqual(p.calls, []);
  assert.match(p.messages.at(-1)!, /Nothing was removed/);
});

test('old and new workspace selections and undo follow a rename, never a reused name', async () => {
  const p = profile();
  const original = p.shared.library.folders[0];
  original.extensions = [];
  p.shared.library.folders[1].extensions = [];
  const a = await p.open(), b = await p.open();
  await a.actions.switch(['Backend']);
  await a.actions.switch(['Web']);
  p.inputs.push('Services', 'Backend');
  await b.actions.rename(folder('Backend'));
  await b.actions.create();
  const old = await p.open({ names: ['Backend'], paused: [] });
  assert.deepEqual(old.snapshot().names, ['Services']);
  await a.actions.undo();
  assert.deepEqual(a.snapshot().names, ['Services']);
  p.prompts.push(async () => 'Delete');
  await b.actions.delete(folder('Services'));
  p.inputs.push('Services');
  await b.actions.create();
  assert.deepEqual(a.snapshot().names, []);
  assert.deepEqual(old.snapshot().names, []);
});

test('reinstalling through VS Code restores the tool without a window reload', async () => {
  const p = profile();
  const a = await p.open();
  p.prompts.push(async () => 'Uninstall');
  await a.actions.uninstall(folder('Web'));
  assert.deepEqual(p.calls, [['workbench.extensions.uninstallExtension', 'tools.web']]);
  assert.equal(a.snapshot().installed.has('tools.web'), false);
  p.inventory.add('tools.other');
  await a.refresh();
  assert.equal(a.snapshot().installed.has('tools.web'), false);
  p.inventory.delete('tools.web');
  await a.refresh();
  assert.equal(a.snapshot().installed.has('tools.web'), false);
  p.inventory.add('tools.web');
  await a.refresh();
  assert.deepEqual(a.snapshot().library.folders[1].extensions, ['tools.web']);
});

test('an explicit reinstall clears a pending removal only when installation succeeds', async () => {
  const p = profile();
  const a = await p.open();
  p.prompts.push(async () => 'Uninstall', async () => 'Install', async () => 'Install');
  await a.actions.uninstall(folder('Web'));
  const failed = mock.method(p.commands, 'executeCommand', async () => { throw new Error('installation failed'); });
  try { await a.actions.install(folder('Web')); } finally { failed.mock.restore(); }
  assert.match(p.messages.at(-1)!, /installation failed/);
  assert.equal(a.snapshot().installed.has('tools.web'), false);
  await a.actions.install(folder('Web'));
  assert.deepEqual(p.calls.at(-1), ['workbench.extensions.installExtension', 'tools.web']);
  assert.deepEqual(a.snapshot().library.folders[1].extensions, ['tools.web']);
});

test('the first uninstall saves only available starter tools and Install Missing can restore them', async () => {
  const p = profile();
  Reflect.deleteProperty(p.shared, 'library');
  p.inventory.add('charliermarsh.ruff');
  Object.assign(p.shared, { seenExtensions: [...p.inventory] });
  const a = await p.open();
  p.prompts.push(async () => 'Cancel', async () => 'Uninstall', async () => 'Install');
  await a.actions.uninstall(folder('Python'));
  assert.equal(p.shared.library, undefined);
  Object.assign(vscode.commands, { executeCommand: async (command: string, id: string) => {
    p.calls.push([command, id]);
    if (command.endsWith('.uninstallExtension')) p.inventory.delete(id);
    else p.inventory.add(id);
  } });
  await a.actions.uninstall(folder('Python'));
  assert.deepEqual(a.snapshot().saved.folders[1].extensions, ['charliermarsh.ruff']);
  assert.deepEqual(a.snapshot().library.folders[1].extensions, []);
  await (await p.open()).actions.install(folder('Python'));
  assert.deepEqual(p.calls, [
    ['workbench.extensions.uninstallExtension', 'charliermarsh.ruff'],
    ['workbench.extensions.installExtension', 'charliermarsh.ruff']
  ]);
});

test('a failed uninstall stops before removing the dependency of the failed tool', async () => {
  const p = profile();
  p.inventory.add('tools.helper');
  p.shared.library.folders[0].extensions.unshift('tools.helper');
  p.manifests.set('tools.py', { extensionDependencies: ['tools.helper'] });
  const a = await p.open();
  Object.assign(vscode.commands, { executeCommand: async (_: string, id: string) => {
    p.calls.push([id]);
    throw new Error('cannot remove');
  } });
  p.prompts.push(async () => 'Uninstall');
  await a.actions.uninstall(folder('Backend'));
  assert.deepEqual(p.calls, [['tools.py']]);
  assert.match(p.messages.at(-1)!, /cannot remove/);
  assert.equal(a.snapshot().installed.size, 3);
});

test('full and single-folder backups retain hidden extensions, and oversized exports never overwrite files', async () => {
  const p = profile();
  p.inventory.delete('tools.web');
  const a = await p.open();
  let file: Uint8Array = Buffer.alloc(0);
  Object.assign(vscode.window, { showSaveDialog: async () => 'backup', showOpenDialog: async () => ['backup'] });
  Object.assign(vscode.workspace, { fs: {
    writeFile: async (_: string, bytes: Uint8Array) => { file = bytes; },
    stat: async () => ({ size: file.length }), readFile: async () => file
  } });
  await a.actions.export(folder('Web'));
  assert.deepEqual(JSON.parse(Buffer.from(file).toString()).folders, [p.shared.library.folders[1]]);
  await a.actions.export();
  p.shared.library.folders = [];
  p.prompts.push(async () => 'Import');
  await a.actions.import();
  assert.deepEqual(a.snapshot().saved.folders[1].extensions, ['tools.web']);
  assert.deepEqual(a.snapshot().library.folders[1].extensions, []);
  const members = Array.from({ length: 80000 }, (_, i) => 'tools.tool-' + i);
  p.shared.library.folders[0].extensions = members.slice(0, 40000);
  await a.actions.export();
  assert.ok(file.length <= 1024 * 1024);
  assert.equal(JSON.parse(Buffer.from(file).toString()).folders[0].extensions.length, 40000);
  const before = file;
  p.shared.library.folders[0].extensions = members;
  await a.actions.export();
  assert.equal(file, before);
  assert.match(p.messages.at(-1)!, /1 MB/);
});

test('a picker and a context menu cannot target a replacement with a recycled name', async () => {
  const p = profile();
  for (const f of p.shared.library.folders) f.extensions = [];
  const a = await p.open(), b = await p.open();
  const old = { ...folder('Backend'), folderId: 'folder:Backend' };
  Object.assign(vscode.window, { showQuickPick: async (items: { label: string }[], options: { title: string }) => {
    if (options.title !== source + 'Switch folder') return;
    p.inputs.push('Services', 'Backend');
    await b.actions.rename(old);
    await b.actions.create();
    return items.find(item => item.label === 'Backend');
  } });
  await a.actions.switch();
  assert.deepEqual(a.snapshot().names, ['Services']);
  p.prompts.push(async () => 'Delete');
  await a.actions.delete(old);
  assert.ok(p.shared.library.folders.some(f => f.name === 'Backend'));
  assert.ok(!p.shared.library.folders.some(f => f.name === 'Services'));
  await a.actions.delete(old);
  assert.match(p.messages.at(-1)!, /no longer exists/);
  await a.actions.switch({ folderIds: ['folder:Web', old.folderId] });
  assert.deepEqual(a.snapshot().names, []);
  assert.ok(p.shared.library.folders.some(f => f.name === 'Backend'));
});

test('an expired request offers a normal reopen once and respects cancellation', async () => {
  const p = profile();
  const { context } = await p.open();
  const key = 'reopen:test';
  for (const answer of ['', 'Reopen Project']) {
    await context.globalState.update(key, { created: Date.now() - 91000, target: '/project' });
    p.prompts.push(async () => answer);
    await resume(context);
    assert.equal(context.globalState.get(key), undefined);
    assert.equal(p.calls.length, answer ? 1 : 0);
  }
  assert.deepEqual(p.calls, [['vscode.openFolder', '/project', { forceReuseWindow: true }]]);
});

test('a matching workspace accepts only a recent launched switch', async t => {
  const { context } = await profile().open();
  const key = 'reopen:test';
  const request = { target: '/app', launched: true, next: { version: 2, ids: [], paused: [] } };
  Object.assign(vscode.workspace, { workspaceFile: { fsPath: '/app' } });
  t.after(() => { Reflect.deleteProperty(vscode.workspace, 'workspaceFile'); });
  await context.globalState.update(key, { ...request, created: Date.now() - 91_000 });
  await initializeProfile(context);
  assert.equal(context.globalState.get(key), undefined);
  assert.equal(readSelection(context).ids, 'all');
  await context.globalState.update(key, { ...request, created: Date.now() });
  await initializeProfile(context);
  assert.deepEqual(readSelection(context).ids, []);
});

test('a switch that expires while waiting for Continue never launches', async t => {
  const { context } = await profile().open();
  const key = 'reopen:test';
  const created = Date.now();
  await context.globalState.update(key, { created, target: '/app', next: { paused: [] } });
  const state = { focused: false };
  Object.assign(vscode.window, { state });
  t.after(() => { Reflect.deleteProperty(vscode.window, 'state'); });
  const launch = t.mock.method((await import('node:child_process')).default, 'execFile', () => { throw new Error('Unexpected launch'); });
  const warning = mock.fn<(message: string, options: { detail: string }) => Promise<undefined>>(async () => undefined);
  Object.assign(vscode.window, {
    showWarningMessage: warning,
    showInformationMessage: async () => {
      assert.equal(context.globalState.get<{ launched?: boolean }>(key)?.launched, undefined);
      state.focused = true;
      t.mock.method(Date, 'now', () => created + 91_000);
      return 'Continue';
    }
  });
  await resume(context);
  assert.equal(context.globalState.get(key), undefined);
  assert.equal(launch.mock.callCount(), 0);
  assert.match(warning.mock.calls[0].arguments[1].detail, /expired/);
});

test('a failed launch needs approval to reopen normally and never replaces another project', async () => {
  const p = profile();
  const { context } = await p.open();
  const key = 'reopen:test';
  for (const action of ['cancel', 'occupied', 'approve']) {
    await context.globalState.update(key, {
      created: Date.now(), target: '/project', next: { paused: [{ id: 'invalid id' }] }
    });
    p.prompts.push(async () => {
      if (action === 'occupied') Object.assign(vscode.workspace, { workspaceFolders: [{ uri: { fsPath: '/other' } }] });
      return action === 'cancel' ? '' : 'Reopen Project';
    });
    await resume(context);
    Reflect.deleteProperty(vscode.workspace, 'workspaceFolders');
    assert.equal(p.calls.length, action === 'approve' ? 1 : 0);
    assert.equal(context.globalState.get(key), undefined);
  }
});

test('the picker represents a partial selection and avoids a duplicate for a full branch', async () => {
  const p = profile();
  p.shared.library.folders[1].parent = 'Backend';
  const a = await p.open({ names: ['Backend'], paused: [] });
  let options: { label: string; folderIds?: string[]; detail: string; description: string }[] = [];
  Object.assign(vscode.window, { showQuickPick: (items: typeof options) => { options = items; } });
  await pickers.pick(a.context, a.snapshot());
  assert.deepEqual(options[0].folderIds, ['folder:Backend']);
  assert.equal(options[0].detail, 'Current combination');
  assert.match(options[0].description, /Reapply/);
  await pickers.pick(a.context, { ...a.snapshot(), names: ['Backend', 'Web'], stale: false });
  assert.equal(options.filter(item => item.description?.includes('Active')).length, 1);
  assert.deepEqual(options[0].folderIds, ['folder:Backend', 'folder:Web']);
  assert.deepEqual(options.find(item => item.label === 'Enable all folders')?.folderIds, options[0].folderIds);
  assert.deepEqual(options.find(item => item.label === 'Disable all folders')?.folderIds, []);
});

test('every reopen needs fresh approval, including repeated sidebar and CLI switches', async t => {
  const p = profile();
  const a = await p.open();
  await a.context.globalState.update('reopenExplained', true);
  Object.assign(a.context, {
    extensionMode: vscode.ExtensionMode.Production, extensionPath: '/ext/self', logUri: { fsPath: normalize('/user/logs/window/test') }
  });
  Object.assign(vscode.workspace, { isTrusted: true, workspaceFolders: [{ uri: { scheme: 'file', fsPath: '/project' } }] });
  t.after(() => {
    Reflect.deleteProperty(vscode.workspace, 'workspaceFolders');
    Reflect.deleteProperty(vscode.workspace, 'isTrusted');
  });
  const warning = mock.fn<(message: string, options: { detail: string }) => Promise<undefined>>(async () => undefined);
  Object.assign(vscode.window, { showWarningMessage: warning });
  await a.actions.switch(['Backend']);
  await a.actions.switch(['Backend']);
  await assert.rejects(a.cli('activate', 'Backend'), /Switch cancelled/);
  assert.equal(warning.mock.callCount(), 3);
  for (const { arguments: [message, options] } of warning.mock.calls) {
    assert.ok(message.startsWith(source));
    assert.match(options.detail, /this window only/);
    assert.match(options.detail, /tools.web/);
  }
  assert.match(warning.mock.calls[2].arguments[1].detail, /Requested by ef/);
  assert.deepEqual(p.calls, []);
  assert.deepEqual(a.snapshot().names, ['Backend', 'Web']);
});

test('the host returns Marketplace results for terminal and JSON requests without changing the workspace', async t => {
  const p = profile();
  const a = await p.open();
  const before = a.snapshot().names;
  const tool = { publisher: { publisherName: 'tools', isDomainVerified: true }, extensionName: 'web',
    statistics: [{ statisticName: 'averagerating', value: 4.75 }] };
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ results: [{ extensions: [tool] }] }));
  const search = await a.cli('search', 'web', '--sort', 'installs', '--min-rating', '4', '--verified', '--json');
  assert.match(search.text, /4\.75/);
  assert.match((await a.cli('info', 'tools.web')).text, /Installed +Yes/);
  const info = await a.cli('info', 'tools.web', '--json');
  assert.ok('installed' in info.data && info.data.installed === true);
  const plain = await a.cli('search', 'web');
  assert.ok('results' in plain.data && Array.isArray(plain.data.results));
  assert.equal(plain.data.results[0].rating, 4.75);
  await assert.rejects(a.cli('info', 'workbench.action.closeFolder', '--json'));
  assert.equal(request.mock.callCount(), 4);
  assert.deepEqual(p.calls, []);
  assert.deepEqual(a.snapshot().names, before);
});

test('unsupported editors cannot send Marketplace queries', async t => {
  const a = await profile().open();
  const request = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected Marketplace request'));
  vscode.env.uriScheme = 'other-editor';
  t.after(() => { vscode.env.uriScheme = 'vscode'; });
  await assert.rejects(a.cli('search', 'web'), /require Microsoft Visual Studio Code/);
  assert.equal(request.mock.callCount(), 0);
});

test('a slow Marketplace lookup leaves local commands available', async t => {
  const a = await profile().open();
  let respond!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { respond = resolve; });
  t.mock.method(globalThis, 'fetch', () => pending);
  const search = a.cli('search', 'example');
  assert.match((await a.cli('list')).text, /Backend/);
  respond(Response.json({ results: [{ extensions: [] }] }));
  assert.match((await search).text, /No matches/);
});
