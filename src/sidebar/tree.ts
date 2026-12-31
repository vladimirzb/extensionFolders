import { cascadeChecks, syncContainers } from '../folders/selection';
import type { SidebarRow, SidebarUpdate } from './messages';

export type SavedTree = { version?: number; expandedIds?: string[]; expandedId?: string; activeIds?: string[]; checkedIds?: string[] };

type Tree = {
  rows: SidebarRow[];
  visible: (SidebarRow & { depth: number })[];
  expanded: Set<string>;
  active: Set<string>;
  checked: Set<string>;
  selected: Set<string>;
  stale: boolean;
  reveal?: string;
};

export function initialTree(saved?: SavedTree): Tree {
  const expanded = new Set(saved?.expandedIds ?? (saved?.expandedId ? [saved.expandedId] : []));
  const active = new Set(saved?.activeIds);
  // Older drafts used empty checks for “restore all”.
  const legacyClear = saved?.version !== 2 && saved?.checkedIds?.length === 0;
  const checked = new Set(legacyClear ? active : saved?.checkedIds ?? active);
  return { ...layout([], expanded), active, checked, stale: false };
}

// The host sends parents first. A child is visible only if we visited its open parent.
export function layout(rows: SidebarRow[], expanded: Set<string>, selected = new Set<string>()) {
  const levels = new Map<string, number>();
  const visible: Tree['visible'] = [];
  const kept = new Set<string>();
  for (const row of rows) {
    const depth = row.parent ? levels.get(row.parent) : 0;
    if (depth === undefined) continue;
    visible.push({ ...row, depth });
    if (expanded.has(row.id)) levels.set(row.id, depth + 1);
    if (selected.has(row.id)) kept.add(row.id);
  }
  return { rows, expanded, visible, selected: kept };
}

export function folderPreviews(rows: SidebarRow[]) {
  const previews = new Map<string, SidebarRow[]>();
  for (const row of rows) {
    if (!row.parent) continue;
    if (!previews.has(row.parent)) previews.set(row.parent, []);
    previews.get(row.parent)!.push(row);
  }
  return previews;
}

export function searchExtensions(rows: SidebarRow[], query: string, collapsed: Set<string>) {
  const term = query.trim().toLowerCase();
  if (!term) return;
  const words = term.split(/\s+/);
  const matches = new Set<string>();
  const keep = new Set<string>();
  const expanded = new Set<string>();
  // Walk backwards so each match keeps its whole path, including collapsed ancestors.
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if ('extensionId' in row) {
      const text = [row.label, row.extensionId, ...(row.tags ?? [])].join(' ').toLowerCase();
      if (!words.every(word => text.includes(word))) continue;
      matches.add(row.extensionId);
      keep.add(row.id);
    } else if (!keep.has(row.id)) continue;
    else if (!collapsed.has(row.id)) expanded.add(row.id);
    if (row.parent) keep.add(row.parent);
  }
  const filtered = rows.filter(row => keep.has(row.id));
  return { visible: layout(filtered, expanded).visible, expanded, count: matches.size };
}

export function refreshTree(previous: Tree, { rows, stale, expand, resetSelection }: SidebarUpdate): Tree {
  const byId = new Map(rows.map(row => [row.id, row]));
  const expanded = new Set([...previous.expanded].filter(id => byId.has(id)));
  const reveal = rows.find(row => row.label === expand && (row.contextValue === 'folder' || row.contextValue === 'unassigned'));
  for (let row = reveal; row; row = row.parent ? byId.get(row.parent) : undefined) expanded.add(row.id);

  const folders = rows.filter(row => row.contextValue === 'folder');
  const active = syncContainers(folders, new Set(folders.filter(f => f.checked).map(f => f.id)));
  const checked = resetSelection ? active : restoreChecks(previous, active, folders);
  // Bulk actions should not target a previous layout after adding or regrouping folders.
  let selected = previous.selected;
  if (selected.size) {
    const parents = new Map(previous.rows.map(row => [row.id, row.parent]));
    const regrouped = rows.some(row => row.contextValue === 'folder' &&
      (!parents.has(row.id) || parents.get(row.id) !== row.parent));
    if (resetSelection || regrouped) selected = new Set();
  }
  return { ...layout(rows, expanded, selected), active, checked, stale, reveal: reveal?.id };
}

function restoreChecks(previous: Tree, active: Set<string>, folders: Extract<SidebarRow, { contextValue: 'folder' }>[]) {
  // Only an applied change to a surviving folder invalidates the draft.
  const known = new Set(previous.rows.map(row => row.id));
  const checked = new Set<string>();
  for (const { id, container } of folders) {
    if (container) continue;
    const added = known.size > 0 && !known.has(id);
    if (!added && previous.active.has(id) !== active.has(id)) return active;
    if ((added ? active : previous.checked).has(id)) checked.add(id);
  }
  return syncContainers(folders, checked);
}

export function toggleFolder({ rows, checked }: Tree, id: string) {
  const next = new Set(checked);
  if (!next.delete(id)) next.add(id);
  return cascadeChecks(rows.filter(row => row.contextValue === 'folder'), checked, next);
}

export function mixedFolders({ rows, checked }: Tree) {
  const mixed = new Set<string>();
  // Walk back up the tree so a single unchecked grandchild can give every ancestor a dash.
  for (let i = rows.length - 1; i >= 0; --i) {
    const { id, parent, contextValue } = rows[i];
    if (contextValue === 'folder' && parent && (mixed.has(id) || checked.has(id) !== checked.has(parent))) mixed.add(parent);
  }
  return mixed;
}
