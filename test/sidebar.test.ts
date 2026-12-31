import test from 'node:test';
import assert from 'node:assert/strict';
import { contributes } from '../package.json';
import { cascadeChecks } from '../src/folders/selection';
import type { SidebarRow } from '../src/sidebar/messages';
import { folderPreviews, initialTree, layout, mixedFolders, refreshTree, searchExtensions, toggleFolder } from '../src/sidebar/tree';

const folder = (id: string, parent?: string, checked = false): SidebarRow =>
  ({ id, label: id, parent, checked, contextValue: 'folder', icon: 'folder', tooltip: id });
const rows: SidebarRow[] = [
  folder('Python'), folder('Testing', 'Python'), folder('Unit', 'Testing'),
  { id: 'Tool', parent: 'Unit', extensionId: 'test.tool', label: 'Tool', icon: 'extensions', tooltip: '', contextValue: 'member' },
  folder('Web')
];

test('collapsed folders preview direct extensions and subfolders without duplicating descendants', () => {
  const paused: SidebarRow = {
    id: 'Linter', parent: 'Python', extensionId: 'test.linter', label: 'Linter', contextValue: 'member',
    icon: 'linter.png', description: 'Paused', tooltip: ''
  };
  const previews = folderPreviews([...rows, paused]);
  assert.deepEqual(previews.get('Unit'), [rows[3]]);
  assert.deepEqual(previews.get('Python'), [rows[1], paused]);
  assert.deepEqual(previews.get('Testing'), [rows[2]]);
  assert.equal(previews.has('Web'), false);
});

test('extension search reveals collapsed ancestors and leaves saved expansion and pending checks alone', () => {
  const tree = refreshTree(initialTree({ expandedIds: ['Web'], checkedIds: ['Python'] }), { rows, stale: false, resetSelection: false });
  const result = searchExtensions(tree.rows, '  ToOl ', new Set())!;
  assert.deepEqual(result.visible.map(row => row.id), ['Python', 'Testing', 'Unit', 'Tool']);
  assert.deepEqual(result.visible.map(row => row.depth), [0, 1, 2, 3]);
  assert.equal(result.count, 1);
  assert.deepEqual(searchExtensions(rows, 'test.tool', new Set(['Testing']))!.visible.map(row => row.id), ['Python', 'Testing']);
  assert.equal(searchExtensions(rows, '  ', new Set()), undefined);
  assert.deepEqual([...tree.expanded], ['Web']);
  assert.deepEqual([...tree.checked], ['Python']);
});

test('search matches names, IDs and tags across shared, paused and uncategorized extensions', () => {
  const shared = { label: 'Py Linter', extensionId: 'publisher.ruff', tags: ['formatting'], icon: 'ruff.png',
    description: 'Paused', contextValue: 'member' as const, tooltip: '' };
  const items: SidebarRow[] = [
    folder('Python'), { ...shared, id: 'first', parent: 'Python' },
    folder('Tools'), { ...shared, id: 'second', parent: 'Tools' },
    { id: 'preset', contextValue: 'preset', label: 'Linter', folderIds: [], icon: 'layers', tooltip: '' },
    { id: 'other', contextValue: 'unassigned', label: 'Uncategorized', icon: 'extensions', tooltip: '' },
    { id: 'loose', contextValue: 'unfiled', label: 'Other', extensionId: 'demo.misc', parent: 'other', icon: 'extensions', tooltip: '' }
  ];
  const find = (query: string) => searchExtensions(items, query, new Set())!;
  for (const query of ['linter', 'PUBLISHER.ruff', 'py  Formatting']) {
    assert.equal(find(query).count, 1);
    assert.deepEqual(find(query).visible.map(row => row.id), ['Python', 'first', 'Tools', 'second']);
  }
  assert.deepEqual(find('demo').visible.map(row => row.id), ['other', 'loose']);
  assert.equal(find('no matches').count, 0);
  assert.deepEqual(find('Python').visible, []);
});

test('checking a collapsed folder includes nested folders and tracks partial selections up to the root', () => {
  const tree = refreshTree(initialTree(), { rows, stale: false, resetSelection: false });
  assert.deepEqual(tree.visible.map(row => row.id), ['Python', 'Web']);
  tree.checked = toggleFolder(tree, 'Python');
  assert.deepEqual([...tree.checked], ['Python', 'Testing', 'Unit']);
  assert.equal(mixedFolders(tree).size, 0);
  tree.checked = toggleFolder(tree, 'Unit');
  assert.deepEqual([...tree.checked], ['Python', 'Testing']);
  assert.deepEqual(mixedFolders(tree), new Set(['Python', 'Testing']));
  assert.equal(toggleFolder(tree, 'Python').size, 0);
});

test('a parent without tools follows its subfolders and clears when the last child is unchecked', () => {
  const rows = [
    { ...folder('Web Development'), container: true },
    folder('TypeScript', 'Web Development'), folder('React', 'Web Development')
  ];
  const tree = refreshTree(initialTree(), { rows, stale: false, resetSelection: false });
  tree.checked = toggleFolder(tree, 'Web Development');
  assert.equal(tree.checked.size, 3);
  tree.checked = toggleFolder(tree, 'React');
  assert.deepEqual([...tree.checked], ['TypeScript']);
  assert.deepEqual(mixedFolders(tree), new Set(['Web Development']));
  tree.checked = toggleFolder(tree, 'TypeScript');
  assert.equal(tree.checked.size, 0);
  tree.checked = toggleFolder(tree, 'React');
  tree.checked = toggleFolder(tree, 'TypeScript');
  assert.equal(tree.checked.size, 3);
  assert.equal(mixedFolders(tree).size, 0);
});

test('revealing a nested folder keeps other folders open and drops hidden highlights on collapse', () => {
  const initial = initialTree();
  initial.expanded.add('Web');
  const tree = refreshTree(initial, { rows, stale: false, resetSelection: false, expand: 'Unit' });
  assert.deepEqual(tree.expanded, new Set(['Python', 'Testing', 'Unit', 'Web']));
  assert.deepEqual(tree.visible.map(row => row.depth), [0, 1, 2, 3, 0]);
  const collapsed = layout(rows, new Set(['Testing', 'Unit', 'Web']), new Set(['Tool', 'Web']));
  assert.deepEqual(collapsed.selected, new Set(['Web']));
});

test('creating or regrouping folders clears bulk highlights without losing pending checkboxes', () => {
  const data = { rows, stale: false, resetSelection: false };
  const tree = refreshTree(initialTree(), data);
  tree.selected.add('Web');
  tree.checked = toggleFolder(tree, 'Python');
  assert.deepEqual(refreshTree(tree, data).selected, new Set(['Web']));
  const grouped = [folder('Web'), folder('Python', 'Web'), ...rows.slice(1, -1)];
  for (const updated of [[...rows, folder('New')], grouped]) {
    const next = refreshTree(tree, { ...data, rows: updated });
    assert.equal(next.selected.size, 0);
    assert.deepEqual(next.checked, tree.checked);
  }
  assert.equal(refreshTree(tree, { ...data, resetSelection: true }).selected.size, 0);
  const enabled = refreshTree(initialTree(), { ...data, rows: [folder('Web', undefined, true)] });
  enabled.checked = toggleFolder(enabled, 'Web');
  const added = refreshTree(enabled, { ...data, rows: [...enabled.rows, folder('New', undefined, true)] });
  assert.deepEqual(added.checked, new Set(['New']));
});

test('deleting an active folder keeps pending checks on surviving folders', () => {
  const rows = ['Python', 'React', 'C'].map(id => folder(id, undefined, true));
  const data = { rows, stale: false, resetSelection: false };
  const tree = refreshTree(initialTree(), data);
  tree.checked = toggleFolder(tree, 'Python');
  const next = refreshTree(tree, { ...data, rows: rows.slice(0, 2) });
  assert.deepEqual(next.active, new Set(['Python', 'React']));
  assert.deepEqual(next.checked, new Set(['React']));
});

test('new empty groups follow the pending checks of their children, including Disable all', () => {
  const rows = ['React', 'TypeScript'].map(id => folder(id, undefined, true));
  const data = { rows, stale: false, resetSelection: false };
  const tree = refreshTree(initialTree(), data);
  const grouped = { ...data, rows: [
    { ...folder('Web', undefined, true), container: true },
    ...rows.map(row => ({ ...row, parent: 'Web' }))
  ] };
  const disabled = refreshTree({ ...tree, checked: new Set() }, grouped);
  assert.equal(disabled.active.size, 3);
  assert.equal(disabled.checked.size, 0);
  assert.equal(mixedFolders(disabled).size, 0);
  const partial = refreshTree({ ...tree, checked: new Set(['React']) }, grouped);
  assert.deepEqual(partial.checked, new Set(['React']));
  assert.deepEqual(mixedFolders(partial), new Set(['Web']));
});

test('refresh keeps pending checkboxes until the host applies a new selection or resets the list', () => {
  const data = { rows, stale: false, resetSelection: false };
  const tree = refreshTree(initialTree(), data);
  tree.checked = toggleFolder(tree, 'Testing');
  assert.deepEqual(refreshTree(tree, { ...data, stale: true }).checked, tree.checked);
  assert.equal(refreshTree(tree, { ...data, resetSelection: true }).checked.size, 0);
  const active = refreshTree(tree, { ...data, rows: [folder('Web', undefined, true)] });
  assert.deepEqual(active.checked, new Set(['Web']));
});

test('a recreated sidebar restores a draft only for the same workspace selection', () => {
  const cleared = { activeIds: ['Web'], checkedIds: [] };
  assert.deepEqual(initialTree(cleared).checked, new Set(['Web']));
  assert.deepEqual(initialTree({ ...cleared, version: 2 }).checked, new Set());
  const draft = initialTree({ expandedIds: ['Python'], activeIds: ['Web'], checkedIds: ['Testing', 'deleted'] });
  const data = { rows: [...rows.slice(0, -1), folder('Web', undefined, true)], stale: false, resetSelection: false };
  const restored = refreshTree(draft, data);
  assert.deepEqual(restored.checked, new Set(['Testing']));
  assert.ok(restored.expanded.has('Python'));
  assert.deepEqual(restored.active, new Set(['Web']));
  assert.deepEqual(refreshTree(draft, { ...data, rows }).checked, new Set());
  assert.deepEqual(refreshTree(draft, { ...data, resetSelection: true }).checked, new Set(['Web']));
});

test('bulk checkbox changes keep exceptions in untouched branches', () => {
  const folders = rows.filter(row => row.contextValue === 'folder');
  const before = new Set(['Python', 'Testing']);
  assert.deepEqual(cascadeChecks(folders, before, new Set([...before, 'Web'])), new Set(['Python', 'Testing', 'Web']));
  assert.deepEqual(cascadeChecks(folders, new Set(), new Set(['Python', 'Web'])), new Set(['Python', 'Testing', 'Unit', 'Web']));
  assert.deepEqual(cascadeChecks(folders, before, new Set(['Testing', 'Web'])), new Set(['Web']));
});

test('the sidebar background still offers New Folder and Organize Uncategorized', () => {
  const [view] = contributes.views.extensionFolders;
  assert.equal(view.type, 'webview');
  const menu = contributes.menus['webview/context'];
  for (const action of ['create', 'organize']) {
    assert.ok(menu.some(item => item.command === 'extensionFolders.' + action && item.when.includes('background')));
  }
});

test('New Subfolder targets a folder, leaving New Folder on the background', () => {
  const command = 'extensionFolders.createSubfolder';
  assert.ok(contributes.commands.some(item => item.command === command));
  assert.deepEqual(contributes.menus['webview/context'].filter(item => item.command === command).map(item => item.when),
    ['webviewId == extensionFolders.tree && webviewSection == folder']);
});

test('Change Folder Icon is available on folders and subfolders only', () => {
  const command = 'extensionFolders.changeIcon';
  assert.ok(contributes.commands.some(item => item.command === command));
  assert.deepEqual(contributes.menus['webview/context'].filter(item => item.command === command).map(item => item.when),
    ['webviewId == extensionFolders.tree && webviewSection == folder']);
});

test('the title bar keeps Sort visible and puts switching and rebuilding in the menu', () => {
  const title = contributes.menus['view/title'];
  assert.deepEqual(title.filter(item => item.group.startsWith('navigation')).map(item => item.command), ['extensionFolders.sort']);
  for (const action of ['switch', 'combine', 'autoCreate']) {
    assert.ok(title.some(item => item.command === 'extensionFolders.' + action));
  }
  const command = 'extensionFolders.autoCreate';
  assert.deepEqual(contributes.menus['webview/context'].filter(item => item.command === command).map(item => item.when),
    ['webviewId == extensionFolders.tree && webviewSection == background']);
});
