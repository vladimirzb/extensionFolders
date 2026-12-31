import { iconName, namedIcon, validIcon } from './icons';
import { indexFolders, nameError, rename, unique, validExtensionId, type Folder, type InstalledExtension, type Inventory, type Library } from './library';

const noise = new Set(['multi-root ready', 'multi-root', 'vscode', 'vs code', 'visual studio code', 'extension', 'extensions']);
const genericTags = new Set([
  'language', 'programming languages', 'intellisense', 'autocomplete', 'syntax highlighting', 'snippets',
  'code', 'debug', 'debugger', 'debugging', 'formatter', 'formatting', 'lint', 'linter', 'testing', 'test'
]);
type TagSource = Partial<InstalledExtension>;
type TagSources = ReadonlyMap<string, TagSource>;
const broadCategories = new Set(['other', 'languages', 'programming languages', 'extension packs']);

export function extensionTags({ keywords }: TagSource): string[] {
  if (!Array.isArray(keywords)) return [];
  return unique(keywords.filter(tag => typeof tag === 'string')
    .map(tag => tag.trim().toLowerCase())
    .filter(tag => !noise.has(tag) && /[\p{L}\p{N}]/u.test(tag) && !nameError(tag)));
}

function groupingTags(source: TagSource) {
  return extensionTags(source).filter(tag => !genericTags.has(tag));
}

function primaryTag(id: string, source: TagSource, tags: string[], languages?: Set<string>) {
  if (source.theme) return source.theme;
  // Skip the publisher prefix. For example, Pylance's Python match comes from its keywords.
  const name = id.slice(id.indexOf('.') + 1);
  const hint = namedIcon(name) ?? namedIcon(source.label ?? '');
  if (hint) return hint;
  const parts = name.split(/[._-]/);
  const known = tags.filter(tag => iconName(tag) || languages?.has(tag));
  const tag = known.find(tag => parts.includes(tag)) ?? known[0];
  return tag ? iconName(tag) ?? tag : parts.find(part => languages?.has(part));
}

export function automaticIcon(folder: Folder, installed: Inventory) {
  if (!folder.extensions.length && Object.hasOwn(families, folder.name)) return;
  const named = namedIcon(folder.name);
  if (named) return named;
  const counts = new Map<string, number>();
  for (const id of folder.extensions) {
    const ext = installed.get(id);
    if (!ext) continue;
    const name = primaryTag(id, ext, groupingTags(ext));
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const [first, second] = [...counts].sort((a, b) => b[1] - a[1]);
  if (first && first[1] !== second?.[1]) return first[0];
}

// Prefer the tool that owns the name (Python) over a companion that only mentions it (Pylance).
export function folderTool(folder: Folder, installed: Inventory) {
  if (folder.icon) return;
  const name = folder.name.toLowerCase();
  const category = iconName(name);
  let match: InstalledExtension | undefined;
  for (const id of folder.extensions) {
    const tool = installed.get(id);
    if (!tool?.icon) continue;
    if (id.endsWith('.' + name) || tool.label.toLowerCase() === name) return tool;
    if (extensionTags(tool).includes(name) || (category && primaryTag(id, tool, groupingTags(tool)) === category)) {
      match ??= tool;
    }
  }
  return match;
}

function assignedFolders(folders: Folder[]) {
  const direct = new Map<string, string>();
  // An empty name marks a shared tool. It has a home, but no single folder to suggest to dependents.
  for (const folder of folders) {
    for (const id of folder.extensions) direct.set(id, direct.has(id) ? '' : folder.name);
  }
  return direct;
}

function tagHints(installed: TagSources, languages: string[], folders: Folder[]) {
  const known = new Set(languages.map(id => id.toLowerCase()));
  const direct = assignedFolders(folders);
  const candidates = new Map<string, string[]>();
  const counts = new Map<string, number>();
  for (const [id, ext] of installed) {
    if (!validExtensionId(id)) continue;
    const tags = groupingTags(ext);
    for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    if (direct.has(id)) continue;
    candidates.set(id, tags);
    const tag = primaryTag(id, ext, tags, known) ?? (ext.languages?.length === 1 ? ext.languages[0] : undefined);
    if (tag && !nameError(tag)) {
      const name = iconName(tag) ?? (ext.label?.toLowerCase() === tag ? ext.label : tag);
      direct.set(id, name);
    }
  }
  return { direct, candidates, counts };
}

// Only inherit an unambiguous, first-hand match. Packs and dependencies can form cycles.
function relatedFolders(installed: TagSources, direct: Map<string, string>) {
  const related = new Map<string, string>();
  function link(id: string, other: string) {
    const name = direct.get(other);
    if (!name || !installed.has(other)) return;
    const previous = related.get(id);
    related.set(id, previous === undefined || previous.toLowerCase() === name.toLowerCase() ? name : '');
  }
  for (const [id, ext] of installed) {
    for (const dep of ext.dependencies ?? []) link(id, dep);
    for (const member of ext.pack ?? []) {
      link(member, id);
      link(id, member);
    }
  }
  return related;
}

/** Organize passes saved to keep existing assignments. Auto-create omits it to regroup every tool. */
export function suggestedFolders(installed: TagSources, languages: string[], saved?: Library) {
  const names = new Map(saved?.folders.map(f => [f.name.toLowerCase(), f.name]));
  const { direct, candidates, counts } = tagHints(installed, languages, saved?.folders ?? []);
  const related = relatedFolders(installed, direct);
  // First match wins. Use a category like Formatters only when stronger clues give no answer.
  const matches = new Map<string, string>();
  for (const [id, tags] of candidates) {
    const tag = direct.get(id) || related.get(id) || tags.find(tag => counts.get(tag)! > 1)
      || installed.get(id)!.categories?.find(c => !broadCategories.has(c.toLowerCase()) && !nameError(c));
    if (!tag || nameError(tag)) continue;
    const key = tag.toLowerCase();
    if (saved?.presets.some(p => p.name.toLowerCase() === key)) continue;
    if (!names.has(key)) names.set(key, tag.replace(/^[a-z]/, letter => letter.toUpperCase()));
    matches.set(id, names.get(key)!);
  }
  return matches;
}

// Appearance gets first choice when there are several theme types. A single type can join Editor Tools.
const themes = ['Color Themes', 'Icon Themes', 'Product Icons', 'Themes'];
const families: Record<string, string[]> = {
  'Web Development': ['JavaScript', 'TypeScript', 'React', 'HTML', 'CSS', 'Sass', 'Tailwind CSS', 'Angular',
    'Vue', 'Svelte', 'Next.js', 'Node.js', 'NestJS', 'Deno', 'ESLint'],
  Appearance: themes,
  'Editor Tools': ['Prettier', ...themes, 'Comments', 'Formatters'],
  'JVM Development': ['Java', 'Maven', 'Gradle'],
  'Python & Notebooks': ['Python', 'Jupyter', 'CSV'],
  DevOps: ['Docker', 'GitHub Actions', 'Kubernetes', 'Terraform', 'Nix'],
  Writing: ['Markdown', 'LaTeX'],
  'C/C++ Development': ['C', 'C++', 'C / C++', 'CMake', 'Clang'],
  '.NET Development': ['.NET', 'C#', 'F#'],
  'Mobile Development': ['Flutter', 'Dart', 'Android', 'Kotlin'],
  Databases: ['SQL', 'PostgreSQL', 'Redis', 'MongoDB'],
  Testing: ['Jest', 'Vitest', 'Playwright', 'Cypress']
};

export type Preferences = Partial<Record<string, boolean>>;
export type FolderGroup = {
  name: string;
  children: (Folder & { technology: string; key: string; optional: boolean; skipped: boolean; picked: boolean; renameTo?: string })[];
};

// JS and JSX can be separate saved folders, but both represent JavaScript.
export function hasTwoTechnologies(folders: { technology: string }[]) {
  return new Set(folders.map(f => f.technology)).size >= 2;
}

// Never rename a whole category on the evidence of just its visible members.
function categoryUpdates(saved: Library, installed: TagSources) {
  const changes = new Map<string, string>();
  for (const f of saved.folders) {
    if (f.name !== 'Themes' && f.name !== 'Formatters') continue;
    if (saved.folders.some(child => child.parent === f.name)) continue;
    const types = new Set(f.extensions.map(id => {
      const ext = installed.get(id);
      if (!ext) return;
      if (f.name === 'Themes') return ext.theme;
      if (namedIcon(id.slice(id.indexOf('.') + 1)) === 'Comments') return 'Comments';
    }));
    const [type] = types;
    if (type && types.size === 1 && !nameError(type, saved)) changes.set(f.name, type);
  }
  return changes;
}

const optionalMatch = (name: string) => name === 'CSV' || name === 'Nix';
export const suggestionKey = (source: string, name: string) => source + '/' + name.toLowerCase();

// A newly installed tool can join an existing group, but never move an existing folder.
export function suggestedParent({ folders }: Library, name: string, preferences: Preferences) {
  const existing = folders.find(f => f.name === name);
  if (existing) return existing.parent;
  for (const [family, types] of Object.entries(families)) {
    if (!types.includes(name) || !(preferences[suggestionKey(family, name)] ?? !optionalMatch(name))) continue;
    const parent = folders.find(f => !f.parent && f.name.toLowerCase() === family.toLowerCase());
    if (parent && folders.some(f => {
      const sibling = iconName(f.name) ?? f.name;
      return f.parent === parent.name && f.extensions.length && sibling !== name && types.includes(sibling);
    })) return parent.name;
  }
}

export function suggestedGroups(library: Library, preferences: Preferences = {}, installed?: Inventory) {
  const { folders, presets } = library;
  const changes = installed && categoryUpdates(library, installed);
  const index = indexFolders(folders);
  const groups: FolderGroup[] = [];
  const claimed = new Set<string>();
  for (const [family, technologies] of Object.entries(families)) {
    const parent = folders.find(f => f.name.toLowerCase() === family.toLowerCase());
    if (parent?.parent || presets.some(p => p.name.toLowerCase() === family.toLowerCase())) continue;
    const name = parent?.name ?? family;
    const children = folders.flatMap((f): FolderGroup['children'] => {
      if ((f.parent && f.parent !== name) || claimed.has(f.name)) return [];
      const renameTo = changes?.get(f.name);
      const technology = renameTo ?? iconName(f.name) ?? f.name;
      if (!technologies.includes(technology)) return [];
      const extensions = installed ? index.members(f).filter(id => installed.has(id)) : index.members(f);
      if (!extensions.length) return [];
      const key = suggestionKey(family, renameTo ?? f.name);
      const optional = optionalMatch(technology);
      const skipped = !f.parent && preferences[key] === false;
      const picked = !!f.parent || (preferences[key] ?? !optional);
      return [{ ...f, extensions, technology, key, optional, skipped, picked, renameTo }];
    });
    if (!hasTwoTechnologies(children.filter(c => !c.optional || c.picked))) continue;
    const existing = hasTwoTechnologies(children.filter(c => c.parent));
    const ready = hasTwoTechnologies(children.filter(c => c.picked));
    for (const child of children) {
      if (existing || !ready) child.picked = ready && !!child.parent;
      claimed.add(child.name);
    }
    children.sort((a, b) => technologies.indexOf(a.technology) - technologies.indexOf(b.technology));
    groups.push({ name, children });
  }
  return groups;
}

// Apply only reviewed names to saved folders. Review counts omit unavailable tools and include descendants.
export function groupFolders(library: Library, groups: FolderGroup[], selected: string[]) {
  const { folders } = library;
  const included = new Set(selected);
  const choices = new Set(groups.flatMap(g => g.children.map(c => c.name)));
  if (included.size !== selected.length || selected.some(name => !choices.has(name))) throw new Error('Invalid folder selection.');
  const byName = new Map(folders.map(f => [f.name, f]));
  const parents: Folder[] = [];
  for (const { name, children } of groups) {
    const chosen = children.filter(c => included.has(c.name));
    if (!chosen.length && !hasTwoTechnologies(children.filter(c => c.parent))) continue;
    if (!hasTwoTechnologies(chosen)) throw new Error('Choose at least two different technologies for ' + name + '.');
    if (!byName.has(name)) parents.push({ name, extensions: [] });
    for (const child of children) {
      const folder = byName.get(child.name)!;
      if (!included.has(child.name)) {
        delete folder.parent;
        continue;
      }
      folder.parent = name;
      if (child.renameTo) rename(library, folder, child.renameTo);
    }
  }
  folders.unshift(...parents);
}

export function libraryFromTags(saved: Library, installed: TagSources, languages: string[], preferences: Preferences = {}): Library | undefined {
  const tools = new Map<string, string[]>();
  for (const [id, name] of suggestedFolders(installed, languages)) {
    if (preferences[suggestionKey(id, name)] === false) continue;
    if (!tools.has(name)) tools.set(name, []);
    tools.get(name)!.push(id);
  }
  if (!tools.size) return;
  const folders: Folder[] = [...tools].map(([name, ids]) => ({ name, extensions: ids.sort() }));
  const groups = suggestedGroups({ ...saved, folders }, preferences);
  const selected = groups.flatMap(g => g.children.filter(c => c.picked).map(c => c.name));
  const positions = new Map(selected.map((name, i) => [name, i]));
  const rank = (f: Folder) => positions.get(f.name) ?? positions.size;
  folders.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  groupFolders({ ...saved, folders }, groups, selected);
  const changes = categoryUpdates(saved, installed);
  const key = (name: string) => (changes.get(name) ?? name).toLowerCase();
  const previous = new Map(saved.folders.map(folder => [key(folder.name), folder]));
  for (const folder of folders) {
    const old = previous.get(folder.name.toLowerCase());
    // Other workspaces still refer to these IDs in their checks and Undo history.
    if (old?.id) folder.id = old.id;
    if (validIcon(old?.icon)) folder.icon = old.icon;
  }
  const names = new Map(folders.map(folder => [folder.name.toLowerCase(), folder.name]));
  const presets = saved.presets
    .filter(p => !names.has(p.name.toLowerCase()) && p.folders.every(name => names.has(key(name))))
    .map(p => ({ ...p, folders: p.folders.map(name => names.get(key(name))!) }));
  return { ...saved, folders, presets };
}
