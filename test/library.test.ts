import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { name, publisher } from '../package.json';
import { automaticIcon, extensionTags, libraryFromTags, suggestedFolders, suggestedGroups, suggestedParent } from '../src/folders/tags';
import { icons } from '../src/folders/icons';
import {
  availableLibrary, extensionIds, mergeLibrary, uncategorized, uninstallPlan,
  exportFolder, folderTree, indexFolders, moveFolders, type FolderOrder, type Inventory
} from '../src/folders/library';
import { describe, extensionsToPause } from '../src/folders/selection';

const self = `${publisher}.${name}`;
const inventory = (ids: string[]): Inventory => new Map(ids.map(id => [id, { id, label: id, dependencies: [], pack: [] }]));
const webAndPython = () => availableLibrary(inventory([
  'dbaeumer.vscode-eslint', 'esbenp.prettier-vscode', 'bradlc.vscode-tailwindcss', 'ms-python.python'
]));

test('starter folders include only matching tools from the current inventory', () => {
  const library = availableLibrary(inventory(['ms-python.python', 'tools.unassigned']));
  assert.deepEqual(library.folders.map(folder => folder.extensions), [[], ['ms-python.python'], [], []]);
  assert.ok(availableLibrary(new Map()).folders.every(folder => folder.extensions.length === 0));
});

test('Uncategorized excludes shared and nested tools and preserves inventory order', () => {
  const installed = inventory(['tools.z', 'tools.shared', 'tools.nested', 'tools.a']);
  const library = availableLibrary(installed);
  library.folders = [
    { name: 'Web', extensions: ['tools.shared', 'tools.missing'] },
    { name: 'React', parent: 'Web', extensions: ['tools.nested', 'tools.shared'] }
  ];
  assert.deepEqual(uncategorized(library, installed), ['tools.z', 'tools.a']);
  assert.equal(installed.size, 4);
});

test('nested folders load parent first and export with their children, independent of the original parent', () => {
  const library = webAndPython();
  library.folders.push({ name: 'Unit tests', parent: 'Testing', extensions: ['tools.test'] },
    { name: 'Testing', parent: 'Python', extensions: [] }, { name: 'Notebooks', parent: 'Python', extensions: [] });
  assert.deepEqual(folderTree(library.folders).map(f => f.name),
    ['Next.js', 'Python', 'Testing', 'Unit tests', 'Notebooks', 'Rust', 'C / C++']);
  const branch = exportFolder(library, 'Testing');
  assert.deepEqual(branch.folders, [
    { name: 'Testing', extensions: [] }, { name: 'Unit tests', parent: 'Testing', extensions: ['tools.test'] }
  ]);
  assert.equal(library.folders.find(f => f.name === 'Testing')?.parent, 'Python');
  assert.deepEqual(mergeLibrary(webAndPython(), library, self), library);
  assert.deepEqual(mergeLibrary(library, branch, self), library);
  const visible = availableLibrary(inventory([]), library);
  assert.deepEqual(visible.folders[4], { name: 'Unit tests', parent: 'Testing', extensions: [] });
});

test('a single folder index can be read repeatedly without changing sibling order', () => {
  const { folders } = webAndPython();
  moveFolders(folders, ['Rust', 'C / C++'], 'Python');
  const index = indexFolders(folders);
  const original = index.tree();
  const expected = ['Python', 'Rust', 'C / C++'];
  assert.deepEqual(index.tree('Python').map(f => f.name), expected);
  assert.deepEqual(index.tree('Python').map(f => f.name), expected);
  assert.deepEqual(index.tree(), original);
});

test('folder counts and sorting include each tool in a branch once, without changing saved order', () => {
  const folders = [
    { name: 'Web', extensions: ['tools.web'] },
    { name: 'Backend', extensions: [] },
    { name: 'Tool 10', parent: 'Backend', extensions: ['tools.py', 'tools.env'] },
    { name: 'tool 2', parent: 'Backend', extensions: ['tools.py'] },
    { name: 'Rust', extensions: ['tools.rust'] }
  ];
  const before = structuredClone(folders);
  const names = (order: FolderOrder) => indexFolders(folders, order).tree().map(f => f.name);
  assert.deepEqual(names('az'), ['Backend', 'tool 2', 'Tool 10', 'Rust', 'Web']);
  assert.deepEqual(names('za'), ['Web', 'Rust', 'Backend', 'Tool 10', 'tool 2']);
  const index = indexFolders(folders);
  assert.deepEqual(index.members(folders[1]), ['tools.py', 'tools.env']);
  for (const folder of folders) assert.equal(index.count(folder), index.members(folder).length);
  assert.deepEqual(names('most'), ['Backend', 'Tool 10', 'tool 2', 'Rust', 'Web']);
  assert.deepEqual(names('fewest'), ['Rust', 'Web', 'Backend', 'tool 2', 'Tool 10']);
  assert.deepEqual(names('original'), before.map(f => f.name));
  assert.deepEqual(folders, before);
});

test('folder identities stay local across full exports, nested exports and imports', () => {
  const library = webAndPython();
  library.folders[0].id = 'original';
  library.folders[1].id = 'nested';
  library.folders[1].parent = 'Next.js';
  for (const data of [exportFolder(library), exportFolder(library, 'Next.js')]) {
    assert.ok(data.folders.every(folder => !('id' in folder)));
    assert.equal(data.folders[1].parent, 'Next.js');
  }
  const imported = mergeLibrary(library, { version: 1, presets: [], folders: [
    { name: 'Next.js', id: 'substitute', extensions: [] },
    { name: 'New', id: 'original', extensions: [] }
  ] }, self);
  assert.equal(imported.folders[0].id, 'original');
  assert.equal(imported.folders.at(-1)?.id, undefined);
});

test('moving a group keeps nested selections together and rejects invalid targets without mutations', () => {
  const { folders } = webAndPython();
  moveFolders(folders, ['Rust'], 'Python');
  moveFolders(folders, ['Python', 'Rust', 'C / C++'], 'Next.js');
  assert.deepEqual(folders.map(f => f.parent), [undefined, 'Next.js', 'Python', 'Next.js']);
  const before = structuredClone(folders);
  assert.throws(() => moveFolders(folders, ['Next.js'], 'Rust'));
  assert.throws(() => moveFolders(folders, ['Python'], 'Python'));
  assert.throws(() => moveFolders(folders, ['Python'], 'Missing'));
  assert.deepEqual(folders, before);
  moveFolders(folders, ['Python']);
  assert.deepEqual(folders.map(f => f.parent), [undefined, undefined, 'Python', 'Next.js']);
});

test('imports reject missing parents, cycles and conflicting locations without changing saved folders', () => {
  const library = webAndPython();
  for (const parent of ['Missing', 'A', 'B', '', true, null]) {
    assert.throws(() => mergeLibrary(library, {
      version: 1, presets: [], folders: [{ name: 'A', parent, extensions: [] }, { name: 'B', parent: 'A', extensions: [] }]
    }, self));
  }
  assert.throws(() => mergeLibrary(library, {
    version: 1, presets: [], folders: [{ name: 'Python', parent: 'Next.js', extensions: [] }]
  }, self));
  assert.deepEqual(library, webAndPython());
});

test('a subfolder can be excluded from a checked branch and shared tools remain available', () => {
  const library = webAndPython();
  library.folders.push({ name: 'Notebooks', parent: 'Python', extensions: ['tools.notes', 'ms-python.python'] });
  const installed = inventory(['ms-python.python', 'tools.notes']);
  const branch = folderTree(library.folders, 'Python').map(f => f.name);
  assert.deepEqual(extensionsToPause(library, branch, installed), []);
  assert.deepEqual(extensionsToPause(library, ['Python'], installed), ['tools.notes']);
  assert.deepEqual(extensionsToPause(library, ['Notebooks'], installed), []);
});

test('tag grouping chooses one technology per installed tool and combines aliases and shared keywords', () => {
  const installed = new Map([
    ['tools.python', { keywords: ['multi-root ready', ' PYTHON ', 'python'] }],
    ['tools.linter', { keywords: ['linter', 'python3'] }],
    ['tools.typescript-next', { keywords: ['JavaScript', 'TypeScript', 'TS'] }],
    ['tools.cpp', { keywords: ['c++'] }],
    ['tools.compiler', { keywords: ['cpp'] }],
    ['tools.nix', { keywords: ['Nix'] }],
    ['tools.one', { keywords: ['CloudKit', 'vscode'] }],
    ['tools.two', { keywords: ['cloudkit'] }],
    ['tools.unknown', { keywords: ['multi-root ready', 'vscode'] }]
  ]);
  const saved = webAndPython();
  const { folders } = libraryFromTags(saved, installed, ['nix'])!;
  assert.deepEqual(folders, [
    { name: 'C++', extensions: ['tools.compiler', 'tools.cpp'] },
    { name: 'Cloudkit', extensions: ['tools.one', 'tools.two'] },
    { name: 'Nix', extensions: ['tools.nix'] },
    { name: 'Python', extensions: ['tools.linter', 'tools.python'] },
    { name: 'TypeScript', extensions: ['tools.typescript-next'] }
  ]);
  assert.deepEqual(libraryFromTags(saved, new Map([...installed].reverse()), ['nix'])?.folders, folders);
  assert.deepEqual(saved, webAndPython());
});

test('generated technology folders keep their icons and form independent groups', () => {
  const names = ['.NET', 'CSV', 'Deno', 'Docker', 'Gradle', 'Java', 'JavaScript', 'Jupyter', 'LaTeX', 'Nix',
    'Python', 'React', 'Rust', 'Tailwind CSS', 'TypeScript'];
  const tools = new Map(names.map((name, i) => ['tools.item' + i, { keywords: [name.toLowerCase()] }]));
  const { folders } = libraryFromTags(webAndPython(), tools, [])!;
  const leaves = folders.filter(f => f.extensions.length);
  assert.deepEqual(new Set(leaves.map(folder => automaticIcon(folder, new Map()))), new Set(names));
  assert.deepEqual(folderTree(folders, 'Web Development').map(f => f.name),
    ['Web Development', 'JavaScript', 'TypeScript', 'React', 'Tailwind CSS', 'Deno']);
  assert.deepEqual(folderTree(folders, 'Python & Notebooks').map(f => f.name), ['Python & Notebooks', 'Python', 'Jupyter']);
  assert.deepEqual(folderTree(folders, 'JVM Development').map(f => f.name), ['JVM Development', 'Java', 'Gradle']);
  assert.equal(folders.length, names.length + 3);
});

test('tag grouping requires distinct technologies and preserves custom icons, presets and exports', () => {
  const saved = webAndPython();
  saved.folders.push({ name: 'Web Development', extensions: [], icon: 'HTML' },
    { name: 'TypeScript', extensions: [], icon: 'React' });
  saved.presets.push({ name: 'Client', folders: ['TypeScript', 'Web Development'] });
  const tools = new Map([['tools.one', { keywords: ['tsx'] }], ['tools.two', { keywords: ['ts'] }]]);
  assert.deepEqual(libraryFromTags(saved, tools, [])?.folders, [
    { name: 'TypeScript', extensions: ['tools.one', 'tools.two'], icon: 'React' }
  ]);
  tools.set('tools.three', { keywords: ['jsx'] });
  const grouped = libraryFromTags(saved, tools, [])!;
  assert.deepEqual(grouped.folders, [
    { name: 'Web Development', extensions: [], icon: 'HTML' },
    { name: 'JavaScript', parent: 'Web Development', extensions: ['tools.three'] },
    { name: 'TypeScript', parent: 'Web Development', extensions: ['tools.one', 'tools.two'], icon: 'React' }
  ]);
  assert.deepEqual(grouped.presets, saved.presets);
  assert.equal(describe(grouped, ['JavaScript', 'TypeScript', 'Web Development']), 'Web Development');
  assert.equal(describe(grouped, ['Web Development', 'TypeScript']), 'Client');
  assert.equal(describe(grouped, ['Web Development', 'JavaScript']), 'Web Development + JavaScript');
  assert.deepEqual(mergeLibrary({ version: 1, folders: [], presets: [], pinned: [] }, exportFolder(grouped), self), grouped);
  assert.deepEqual(libraryFromTags(grouped, new Map([...tools].reverse()), []), grouped);
});

test('group review counts nested tools once without moving a technology out of its own parent', () => {
  const library = webAndPython();
  library.folders = [
    { name: 'TS', extensions: [] },
    { name: 'Testing', parent: 'TS', extensions: ['tools.test', 'tools.shared'] },
    { name: 'React', parent: 'TS', extensions: ['tools.shared'] },
    { name: 'JavaScript', extensions: ['tools.js'] },
    { name: 'Next.js', extensions: [] }
  ];
  assert.deepEqual(suggestedGroups(library)[0].children.map(({ name, extensions }) => ({ name, extensions })), [
    { name: 'JavaScript', extensions: ['tools.js'] },
    { name: 'TS', extensions: ['tools.test', 'tools.shared'] }
  ]);
  assert.deepEqual(library.folders[0].extensions, []);
});

test('two saved aliases need another technology to form a group', () => {
  const library = webAndPython();
  const parent = 'Web Development';
  library.folders = [
    { name: parent, extensions: [] },
    { name: 'JS', parent, extensions: ['tools.js'] },
    { name: 'JSX', parent, extensions: ['tools.jsx'] }
  ];
  assert.deepEqual(suggestedGroups(library), []);
  assert.equal(suggestedParent(library, 'JavaScript', {}), undefined);
  assert.equal(suggestedParent(library, 'TypeScript', {}), parent);
  library.folders.push({ name: 'TypeScript', extensions: ['tools.ts'] });
  assert.ok(suggestedGroups(library)[0].children.every(c => c.picked));
});

test('a preset or a nested parent with the same name prevents accidental grouping', () => {
  const saved = webAndPython();
  const tools = inventory(['tools.ts', 'tools.js']);
  saved.presets.push({ name: 'WEB development', folders: ['TypeScript', 'JavaScript'] });
  const flat = libraryFromTags(saved, tools, [])!;
  assert.deepEqual(flat.presets, saved.presets);
  assert.equal(flat.folders.length, 2);
  assert.deepEqual(suggestedGroups(flat), []);
  flat.presets = [];
  flat.folders.push({ name: 'Web Development', parent: 'JavaScript', extensions: [] });
  assert.deepEqual(suggestedGroups(flat), []);
});

test('all families use distinct installed technologies and keep ambiguous tools separate', () => {
  const expected = {
    'Web Development': ['JavaScript', 'TypeScript'],
    'Editor Tools': ['Prettier', 'Comments'],
    'JVM Development': ['Java', 'Maven', 'Gradle'],
    'Python & Notebooks': ['Python', 'Jupyter'],
    DevOps: ['Docker', 'GitHub Actions', 'Kubernetes', 'Terraform'],
    Writing: ['Markdown', 'LaTeX'],
    'C/C++ Development': ['C', 'C++', 'CMake', 'Clang'],
    '.NET Development': ['.NET', 'C#', 'F#'],
    'Mobile Development': ['Flutter', 'Dart', 'Android', 'Kotlin'],
    Databases: ['SQL', 'PostgreSQL', 'Redis', 'MongoDB'],
    Appearance: ['Color Themes', 'Icon Themes', 'Product Icons'],
    Testing: ['Jest', 'Vitest', 'Playwright', 'Cypress']
  };
  const separate = ['Nix', 'CSV', 'Rust'];
  const tags = [...Object.values(expected).flat(), ...separate];
  const tools = new Map(tags.map((tag, i) => ['tools.item' + i, { keywords: [tag.toLowerCase()] }]));
  const result = libraryFromTags(webAndPython(), tools, [])!;
  const index = indexFolders(result.folders);
  assert.equal(index.tree().length, tools.size + Object.keys(expected).length);
  for (const [parent, members] of Object.entries(expected)) {
    assert.deepEqual(index.children.get(parent)?.map(f => f.name), members, parent);
    assert.equal(index.members(index.byName.get(parent)!).length, members.length);
  }
  for (const name of separate) assert.equal(index.byName.get(name)!.parent, undefined);
  assert.deepEqual(libraryFromTags(result, new Map([...tools].reverse()), []), result);
  assert.deepEqual(mergeLibrary({ version: 1, folders: [], presets: [], pinned: [] }, exportFolder(result), self), result);
});

test('specific tools beat broad tags and pack members keep their technology folders', () => {
  const tools = inventory(['tools.java-pack', 'tools.maven', 'tools.gradle', 'tools.playwright', 'tools.vitest', 'tools.clangd', 'tools.cmake']);
  tools.get('tools.java-pack')!.pack = ['tools.maven', 'tools.gradle'];
  for (const id of ['tools.maven', 'tools.gradle']) tools.get(id)!.keywords = ['java'];
  for (const id of ['tools.playwright', 'tools.vitest']) tools.get(id)!.keywords = ['javascript', 'testing'];
  tools.get('tools.clangd')!.keywords = ['cpp'];
  const { folders } = libraryFromTags(webAndPython(), tools, [])!;
  assert.deepEqual(folderTree(folders, 'JVM Development').map(f => f.name), ['JVM Development', 'Java', 'Maven', 'Gradle']);
  assert.deepEqual(folderTree(folders, 'Testing').map(f => f.name), ['Testing', 'Vitest', 'Playwright']);
  assert.deepEqual(folderTree(folders, 'C/C++ Development').map(f => f.name), ['C/C++ Development', 'CMake', 'Clang']);
});

test('one theme type joins Editor Tools and two types form Appearance without duplicating extensions', () => {
  const tools = inventory(['tools.dev-icons', 'tools.other-icons', 'tools.prettier', 'aaron-bond.better-comments']);
  tools.get('aaron-bond.better-comments')!.categories = ['Formatters'];
  for (const id of ['tools.dev-icons', 'tools.other-icons']) {
    tools.get(id)!.theme = 'Icon Themes';
    tools.get(id)!.keywords = ['theme', 'typescript'];
  }
  const first = libraryFromTags(webAndPython(), tools, [])!;
  assert.deepEqual(folderTree(first.folders, 'Editor Tools').map(f => f.name), ['Editor Tools', 'Prettier', 'Icon Themes', 'Comments']);
  assert.equal(first.folders.length, 4);
  tools.set('tools.colors', { id: 'tools.colors', theme: 'Color Themes', label: 'Dark', dependencies: [], pack: [] });
  const second = libraryFromTags(first, tools, [])!;
  assert.deepEqual(folderTree(second.folders, 'Editor Tools').map(f => f.name), ['Editor Tools', 'Prettier', 'Comments']);
  assert.deepEqual(folderTree(second.folders, 'Appearance').map(f => f.name), ['Appearance', 'Color Themes', 'Icon Themes']);
  assert.equal(second.folders.flatMap(f => f.extensions).length, tools.size);
});

test('icon aliases, tag priority and name fallbacks agree without matching publisher names', () => {
  for (const [name, { file }] of icons) assert.ok(existsSync('webview/assets/' + file + '.svg'), name);
  const installed = inventory(['tools.prettier-vscode', 'tools.pretty-ts-errors', 'tools.ui', 'python.unrelated']);
  installed.get('tools.prettier-vscode')!.keywords = ['JavaScript', ' Prettier ', 'VSCODE', 'prettier', 'formatter'];
  installed.get('tools.ui')!.keywords = ['tsx'];
  assert.deepEqual(extensionTags(installed.get('tools.prettier-vscode')!), ['javascript', 'prettier', 'formatter']);
  assert.deepEqual(libraryFromTags(webAndPython(), installed, [])?.folders, [
    { name: 'Prettier', extensions: ['tools.prettier-vscode'] },
    { name: 'TypeScript', extensions: ['tools.pretty-ts-errors', 'tools.ui'] }
  ]);
  const group = { name: 'Frontend', extensions: [...installed.keys()] };
  assert.equal(automaticIcon(group, installed), 'TypeScript');
  assert.equal(automaticIcon({ ...group, name: 'React tools' }, installed), 'React');
  installed.delete('tools.ui');
  assert.equal(automaticIcon(group, installed), undefined);
});

test('exports preserve folder icons and imports reject unsafe values without overriding an existing choice', () => {
  const library = webAndPython();
  library.folders.push({ name: 'Tools', parent: 'Python', extensions: [], icon: 'Jupyter' });
  const branch = exportFolder(library, 'Tools');
  assert.deepEqual(branch.folders, [{ name: 'Tools', extensions: [], icon: 'Jupyter' }]);
  assert.equal(mergeLibrary(webAndPython(), branch, self).folders.at(-1)?.icon, 'Jupyter');
  branch.folders[0].icon = 'Docker';
  assert.equal(mergeLibrary(library, branch, self).folders.at(-1)?.icon, 'Jupyter');
  for (const icon of ['../secrets', 'https://host/img', 'data:image/svg+xml,<svg/>', 'data:image/png;base64,AAAA', null]) {
    assert.throws(() => mergeLibrary(library, { ...branch, folders: [{ ...branch.folders[0], icon }] }, self), /Invalid folder icon/);
  }
});

test('a tag preview keeps only compatible presets and never changes the source library', () => {
  const saved = webAndPython();
  saved.folders[1].icon = 'Jupyter';
  saved.presets.push({ name: 'Pair', folders: ['Python', 'Rust'] },
    { name: 'Missing', folders: ['Python', 'Next.js'] }, { name: 'Java', folders: ['Rust', 'Python'] });
  const installed = new Map(['python', 'rust', 'java'].map(tag => ['tools.' + tag, { keywords: [tag] }]));
  const next = libraryFromTags(saved, installed, []);
  assert.ok(next);
  assert.equal(next.folders.find(folder => folder.name === 'Python')?.icon, 'Jupyter');
  assert.deepEqual(next.presets, [saved.presets[0]]);
  assert.equal(saved.presets.length, 3);
  assert.deepEqual(mergeLibrary({ version: 1, folders: [], pinned: [], presets: [] }, next, self), next);
});

test('no valid groups means no replacement, even with repeated invalid or generic tags', () => {
  const invalid = ['multi-root ready', 'vscode', '$(trash)', 'All extensions', 'uncategorized', 'a\nb', 'a'.repeat(49), null, ''];
  const installed = new Map([
    ['tools.one', { keywords: invalid }], ['tools.two', { keywords: invalid }],
    ['tools.three', { keywords: 'python' }], ['tools.four', {}], ['tools.five', { keywords: ['unique', 'unique'] }]
  ]);
  assert.equal(libraryFromTags(webAndPython(), installed, []), undefined);
  assert.equal(libraryFromTags(webAndPython(), new Map(), []), undefined);
});

test('language contributions and specific categories fill gaps without overriding stronger matches', () => {
  const installed = new Map([
    ['tools.pretty-ts-errors', { languages: ['type'], categories: ['Debuggers'] }],
    ['tools.support', { languages: ['py'], categories: ['Snippets'] }],
    ['tools.annotator', { categories: ['Other', 'Programming Languages', '$(trash)', 'Formatters'] }],
    ['tools.multiple', { languages: ['json', 'yaml'], categories: ['Extension Packs', 'Languages'] }],
    ['tools.invalid', { languages: ['Uncategorized'] }]
  ]);
  assert.deepEqual(libraryFromTags(webAndPython(), installed, [])?.folders, [
    { name: 'Formatters', extensions: ['tools.annotator'] },
    { name: 'Python', extensions: ['tools.support'] },
    { name: 'TypeScript', extensions: ['tools.pretty-ts-errors'] }
  ]);
});

test('suggestions use assigned tools as evidence, skip preset collisions and avoid ambiguous or circular links', () => {
  const saved = webAndPython();
  saved.folders[1].name = 'PYTHON';
  saved.folders[0].extensions.push('tools.shared');
  saved.folders[1].extensions.push('tools.shared');
  saved.presets.push({ name: 'Testing', folders: ['Next.js', 'PYTHON'] });
  const installed = new Map([
    ['ms-python.python', { pack: ['tools.child', 'tools.missing'] }],
    ['esbenp.prettier-vscode', { keywords: ['cloudkit'] }],
    ['tools.other', { keywords: ['cloudkit'] }],
    ['tools.helper', { dependencies: ['esbenp.prettier-vscode'] }],
    ['tools.child', {}],
    ['tools.conflict', { dependencies: ['ms-python.python', 'esbenp.prettier-vscode'] }],
    ['tools.ambiguous', { dependencies: ['tools.conflict'] }],
    ['tools.shared', { keywords: ['python'] }],
    ['tools.dependent', { dependencies: ['tools.shared'] }],
    ['tools.one', { pack: ['tools.two'] }],
    ['tools.two', { pack: ['tools.one'] }],
    ['tools.ready', { keywords: ['py'] }],
    ['tools.suite', { categories: ['Testing'] }]
  ]);
  assert.deepEqual(Object.fromEntries(suggestedFolders(installed, [], saved)), {
    'tools.other': 'Cloudkit', 'tools.helper': 'Next.js', 'tools.child': 'PYTHON', 'tools.ready': 'PYTHON'
  });
});

test('clearing all checks pauses assigned tools once and keeps unassigned tools enabled', () => {
  const library = webAndPython();
  const [web, python] = library.folders;
  library.folders[2].extensions.push('rust-lang.rust-analyzer');
  web.extensions.push('tools.shared');
  python.extensions.push('tools.shared');
  library.pinned.push('esbenp.prettier-vscode');
  const installed = inventory([...web.extensions, ...python.extensions, 'rust-lang.rust-analyzer', 'tools.unassigned']);
  assert.deepEqual(extensionsToPause(library, ['Next.js', 'Python'], installed), ['rust-lang.rust-analyzer']);
  assert.deepEqual(extensionsToPause(library, ['Python'], installed),
    ['dbaeumer.vscode-eslint', 'esbenp.prettier-vscode', 'bradlc.vscode-tailwindcss', 'rust-lang.rust-analyzer']);
  assert.deepEqual(extensionsToPause(library, [], installed),
    [...new Set([...web.extensions, ...python.extensions, 'rust-lang.rust-analyzer'])]);
  assert.equal(describe(library, []), 'All folders off');
  assert.throws(() => extensionsToPause(library, ['deleted'], installed));
});

test('unavailable members and pins stay hidden without losing saved folders or presets', () => {
  const library = webAndPython();
  const names = ['Python', 'Next.js'];
  library.presets.push({ name: 'Fullstack', folders: names });
  library.folders.push({ name: 'Custom', extensions: ['tools.hidden'] });
  library.pinned.push('tools.hidden', 'ms-python.python');
  const installed = inventory(['ms-python.python']);
  const visible = availableLibrary(installed, library);
  assert.deepEqual(visible.folders.map(f => f.extensions), [[], ['ms-python.python'], [], [], []]);
  assert.deepEqual(visible.pinned, ['ms-python.python']);
  assert.equal(describe(visible, ['Next.js', 'Python']), 'Fullstack');
  assert.deepEqual(extensionsToPause(visible, names, installed), []);
  const restored = availableLibrary(inventory(['tools.hidden', 'ms-python.python']), library);
  assert.deepEqual(restored.folders.at(-1)?.extensions, ['tools.hidden']);
  assert.deepEqual(restored.pinned, ['tools.hidden', 'ms-python.python']);
});

test('unmanaged extensions keep their transitive dependencies when switching or removing a folder', () => {
  const library = webAndPython();
  const folder = library.folders[0];
  const installed = inventory([...folder.extensions, 'tools.unassigned']);
  const [first, second, third] = folder.extensions;
  installed.get('tools.unassigned')!.dependencies.push(first);
  installed.get(first)!.dependencies.push(second);
  assert.deepEqual(extensionsToPause(library, ['Python'], installed), [third]);
  assert.deepEqual(extensionsToPause(library, [], installed), [third]);
  assert.deepEqual(uninstallPlan(library, folder, installed), { remove: [third], kept: [first, second] });
});

test('cleanup protects shared members and packs with collateral removals', () => {
  const library = webAndPython();
  const [folder, other] = library.folders;
  const installed = inventory(folder.extensions);
  const [first, second, third] = folder.extensions;
  other.extensions.push(first, second);
  installed.get(third)!.pack = [first];
  assert.deepEqual(uninstallPlan(library, folder, installed).remove, []);
  installed.get(third)!.pack = ['tools.outside'];
  assert.deepEqual(uninstallPlan(library, folder, installed).remove, []);
});

test('imports merge without mutating the original, reject malformed data and round-trip', () => {
  const library = webAndPython();
  const data = { version: 1, folders: [{ name: 'Python', extensions: ['Tools.Extra', 'tools.extra'] }],
    pinned: ['tools.extra'], presets: [{ name: 'Both', folders: ['Python', 'Next.js'] }] };
  const merged = mergeLibrary(library, data, self);
  assert.equal(merged.folders[1].extensions.at(-1), 'tools.extra');
  assert.deepEqual(merged.pinned, ['tools.extra']);
  assert.deepEqual(mergeLibrary(merged, { version: 1, folders: [], presets: [] }, self), merged);
  assert.deepEqual(mergeLibrary(merged, JSON.parse(JSON.stringify(merged)), self), merged);
  assert.deepEqual(library, webAndPython());
  assert.throws(() => mergeLibrary(library, { ...data, presets: [{ name: 'Bad', folders: ['missing'] }] }, self));
  assert.throws(() => mergeLibrary(library, { ...data, folders: [null] }, self));
  assert.throws(() => mergeLibrary(library, { ...data, presets: [null] }, self), /printable/);
  for (const name of ['$(trash)', 'A\x00B', 'A\x1fB', 'A\x7fB']) {
    assert.throws(() => mergeLibrary(library, { ...data, folders: [{ name, extensions: [] }] }, self), /printable/);
  }
  for (const value of ['a.b --force', 'file:///tmp/tool.vsix', 'vscode.git', self, null]) {
    assert.throws(() => extensionIds([value], self));
  }
});

test('large imports keep exact matches, preset references and case conflicts distinct', () => {
  const folders = Array.from({ length: 6000 }, (_, i) => ({ name: 'Folder ' + i, extensions: ['tools.test'] }));
  const preset = { name: 'Everything', folders: folders.map(f => f.name) };
  const library = mergeLibrary(webAndPython(), { version: 1, folders, presets: [preset] }, self);
  assert.equal(library.folders.length, 6004);
  assert.deepEqual(library.presets, [preset]);
  const merge = (folders: unknown[], presets: unknown[] = []) => mergeLibrary(library, { version: 1, folders, presets }, self);
  assert.deepEqual(merge([folders[0]], [preset]), library);
  for (const name of ['folder 0', 'Everything', 'Uncategorized', 'All extensions']) {
    assert.throws(() => merge([{ name, extensions: [] }]), /already in use/);
  }
  assert.throws(() => merge([], [{ name: 'New preset', folders: ['folder 0'] }]), /invalid/);
  assert.throws(() => merge([], [{ name: 'Folder 1', folders: ['Folder 0'] }]), /already in use/);
  assert.throws(() => merge([], [{ name: 'everything', folders: ['Folder 0'] }]), /already in use/);
  assert.throws(() => merge([], [{ name: 'Everything', folders: ['Folder 0'] }]), /already exists/);
});
