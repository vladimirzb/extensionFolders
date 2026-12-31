import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react';
import type { SidebarRow } from '../src/sidebar/messages';
import { Icon } from './Icon';
import { folderPreviews, initialTree, layout, mixedFolders, searchExtensions, toggleFolder } from '../src/sidebar/tree';
import { useMarquee } from './useMarquee';
import { vscode } from './vscode';

function FolderControls({ id, label, checked, mixed, toggle }: {
  id: string; label: string; checked: boolean; mixed: boolean; toggle: () => void;
}) {
  const mixedTitle = checked ? 'Includes this folder and only some subfolders. Click to clear all.'
    : 'Only subfolders are included. Click to include everything in this folder.';
  return <>
    <button title="Add Extensions" aria-label={'Add extensions to ' + label}
      onClick={() => vscode.postMessage({ type: 'add', id })}><Icon name="add" /></button>
    <label className="folder-check" title={mixed ? mixedTitle : 'Check to enable or clear to pause this folder and its subfolders, then click Apply'}>
      <input type="checkbox" aria-label={'Include ' + label} value={id} checked={checked}
        ref={box => { if (box) box.indeterminate = mixed; }} onChange={toggle} />
    </label>
  </>;
}

const rowElement = (id: string) => document.querySelector<HTMLElement>(`.row[data-id="${CSS.escape(id)}"]`);
const focusRow = (id?: string) => { if (id) rowElement(id)?.focus(); };
const draggable = (item: SidebarRow) => item.contextValue === 'folder' || 'extensionId' in item;

type Tree = ReturnType<typeof initialTree>;
type View = ReturnType<typeof useFolderTree>;

function useDrag(visible: SidebarRow[], selected: Set<string>, select: (id: string, event: Partial<React.MouseEvent>) => void) {
  const [drop, setDrop] = useState<string>();
  const dragging = useRef<{ type: 'move' | 'moveFolders'; sources: string[] }>(undefined);

  function dragStart(event: DragEvent, item: SidebarRow) {
    if (!draggable(item)) return;
    // A rectangle can include both folders and tools. The row being dragged decides which group moves.
    const folders = item.contextValue === 'folder';
    const sources = selected.has(item.id) ? visible.filter(row => selected.has(row.id) &&
      (folders ? row.contextValue === 'folder' : 'extensionId' in row)).map(row => row.id) : [item.id];
    if (!selected.has(item.id)) select(item.id, {});
    dragging.current = { type: folders ? 'moveFolders' : 'move', sources };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-extension-folders', item.id);
  }

  function dragOver(event: DragEvent) {
    const drag = dragging.current;
    if (!drag || !(event.target instanceof Element)) return;
    const target = event.target.closest<HTMLElement>('.row');
    const allowed = drag.type === 'moveFolders' ? !target || target.classList.contains('folder') : !!target;
    if (!allowed || event.target.closest('.actions, .preset')) {
      setDrop(undefined);
      return;
    }
    event.preventDefault();
    const id = target?.dataset.id;
    if (event.type === 'dragover') return setDrop(id);
    if (id) vscode.postMessage({ ...drag, id });
    else if (drag.type === 'moveFolders') vscode.postMessage({ type: 'moveFolders', sources: drag.sources });
    endDrag();
  }

  function endDrag() {
    dragging.current = undefined;
    setDrop(undefined);
  }

  return { drop, dragStart, dragOver, endDrag };
}

function useSelection(visible: SidebarRow[], selected: Set<string>, setTree: React.Dispatch<React.SetStateAction<Tree>>) {
  const anchor = useRef<string>(undefined);
  function highlight(ids: Set<string>, start = [...ids].at(-1)) {
    anchor.current = start;
    setTree(previous => ({ ...previous, selected: ids }));
  }

  function select(id: string, event: Partial<React.MouseEvent>) {
    const from = visible.findIndex(item => item.id === anchor.current);
    if (event.shiftKey && selected.size && from !== -1) {
      const to = visible.findIndex(item => item.id === id);
      const range = visible.slice(Math.min(from, to), Math.max(from, to) + 1);
      highlight(new Set(range.filter(draggable).map(item => item.id)), anchor.current);
    } else {
      const next = new Set(event.ctrlKey || event.metaKey ? selected : []);
      if (!next.delete(id)) next.add(id);
      highlight(next, id);
    }
    focusRow(id);
  }

  const marquee = useMarquee(selected, highlight);
  const drag = useDrag(visible, selected, select);
  return { highlight, select, marquee, drag };
}

// Keep drafts, search and keyboard focus alive when the sidebar switches to another page.
export function useFolderTree(profileKey: string) {
  const [tree, setTree] = useState(() => initialTree(vscode.getState()?.drafts?.[profileKey]));
  const { rows, active, checked, selected, stale, reveal } = tree;
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set<string>());
  const results = useMemo(() => searchExtensions(rows, query, collapsed), [rows, query, collapsed]);
  const { visible, expanded } = results ?? tree;
  const [cursor, setCursor] = useState<string>();
  const restoreFocus = useRef(false);
  const current = visible.find(row => row.id === cursor)?.id ?? visible[0]?.id;
  const mixed = mixedFolders(tree);
  // Highlighted rows are for bulk edits. Only checkboxes decide what Apply sends to VS Code.
  const folderIds = visible.filter(row => row.contextValue === 'folder' && selected.has(row.id)).map(row => row.id);
  const changed = rows.some(row => row.contextValue === 'folder' && row.checked !== checked.has(row.id));
  const selection = useSelection(visible, selected, setTree);

  useEffect(() => {
    const draft = { version: 2, expandedIds: [...tree.expanded], activeIds: [...active], checkedIds: [...checked] };
    vscode.setState({ drafts: { ...vscode.getState()?.drafts, [profileKey]: draft } });
  }, [tree.expanded, active, checked, profileKey]);

  useLayoutEffect(() => {
    if (restoreFocus.current && document.activeElement === document.body) focusRow(reveal ?? current);
    restoreFocus.current = false;
  }, [rows, reveal, current]);

  useLayoutEffect(() => {
    if (reveal) rowElement(reveal)?.scrollIntoView({ block: 'nearest' });
  }, [rows, reveal]);

  function discard() {
    setTree(previous => ({ ...previous, checked: previous.active }));
    focusRow(current);
  }

  function search(value: string) {
    setQuery(value);
    setCollapsed(new Set());
    if (!value) searchInput.current?.focus();
  }

  function expand(id: string, child?: string) {
    if (results) {
      const next = new Set(collapsed);
      if (!next.delete(id)) next.add(id);
      setCollapsed(next);
      return focusRow(id);
    }
    setTree(previous => {
      const next = new Set(previous.expanded);
      if (child) next.add(id).add(child);
      else if (!next.delete(id)) next.add(id);
      return { ...previous, ...layout(previous.rows, next, previous.selected), reveal: child };
    });
    if (child) restoreFocus.current = true;
    else focusRow(id);
  }

  function toggle(id: string) {
    setTree(previous => ({ ...previous, checked: toggleFolder(previous, id) }));
  }

  return { rows, checked, selected, stale, visible, expanded, current, mixed, folderIds, changed, results, query,
    searchInput, setTree, restoreFocus, setCursor, search, expand, toggle, discard, ...selection };
}

function useShortcuts(state: View, disabled: boolean) {
  const { query, searchInput, search, selected, visible, folderIds, changed, highlight, discard, marquee: { cancel } } = state;
  useEffect(() => {
    if (disabled) return;
    function searchShortcut(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key === 'f') {
        event.preventDefault();
        event.stopPropagation(); // Otherwise VS Code also opens Find in the editor.
        searchInput.current?.focus();
        searchInput.current?.select();
        return true;
      }
      if (event.key === 'Escape' && query) {
        event.preventDefault();
        event.stopPropagation();
        search('');
        return true;
      }
      return event.target instanceof Element && event.target.closest('.extension-search');
    }
    function shortcut(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || searchShortcut(event)) return;
      if (event.key === 'Escape') {
        if (cancel.current) cancel.current();
        else if (selected.size) highlight(new Set());
        else if (changed) discard();
      } else if ((event.ctrlKey || event.metaKey) && event.key === 'a') {
        event.preventDefault();
        highlight(new Set(visible.filter(row => row.contextValue === 'folder').map(row => row.id)));
      } else if (event.key === 'Delete' && !event.repeat && folderIds.length) {
        event.preventDefault();
        vscode.postMessage({ type: 'deleteFolders', ids: folderIds });
      }
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  });
}

function navigate(event: KeyboardEvent<HTMLDivElement>, index: number, state: View) {
  if (event.target !== event.currentTarget) return;
  const { visible, searchInput, expanded, expand, toggle, select } = state;
  const item = visible[index];
  const { id, parent, contextValue } = item;
  function moveRight() {
    if (!expanded.has(id) && (contextValue === 'folder' || contextValue === 'unassigned')) expand(id);
    else if (visible[index + 1]?.parent === id) focusRow(visible[index + 1].id);
  }
  function space() {
    if (contextValue === 'folder') toggle(id);
    else if ('extensionId' in item) select(id, { ctrlKey: true });
  }
  switch (event.key) {
    case 'ArrowDown': focusRow(visible[index + 1]?.id); break;
    case 'ArrowUp':
      if (index) focusRow(visible[index - 1].id);
      else searchInput.current?.focus();
      break;
    case 'Home': focusRow(visible[0].id); break;
    case 'End': focusRow(visible.at(-1)?.id); break;
    case 'ArrowLeft':
      if (expanded.has(id)) expand(id);
      else focusRow(parent);
      break;
    case 'ArrowRight': moveRight(); break;
    case 'Enter': event.currentTarget.click(); break;
    case ' ': space(); break;
    default: return;
  }
  event.preventDefault();
}

function rowContext(item: SidebarRow, { selected, folderIds }: View) {
  const { id, contextValue, label, parent } = item;
  return JSON.stringify({ webviewSection: contextValue, contextValue, label,
    extensionId: 'extensionId' in item ? item.extensionId : undefined,
    folderId: contextValue === 'folder' ? id : parent,
    multipleFolders: contextValue === 'folder' && selected.has(id) && folderIds.length > 1 });
}

function RowDescription({ state, item }: { state: View; item: SidebarRow }) {
  if (item.contextValue === 'folder' && item.checked !== state.checked.has(item.id)) {
    return <span className="description pending" title="Click Apply to update this folder">Pending</span>;
  }
  const member = 'extensionId' in item;
  if (!item.description || (state.results && !member && item.description !== 'Reapply')) return null;
  return <span className="description" data-status={member ? item.description : undefined}>{item.description}</span>;
}

function TreeRow({ state, index, preview }: { state: View; index: number; preview?: SidebarRow[] }) {
  const { visible, expanded, checked, mixed, current, selected, setCursor, select, expand, toggle, results, drag } = state;
  const item = visible[index];
  const { id, parent, contextValue, label, depth } = item;
  const member = 'extensionId' in item;
  const open = contextValue === 'folder' || contextValue === 'unassigned' ? expanded.has(id) : undefined;
  const active = contextValue === 'folder' && item.checked;
  const showLogos = !results && !open && preview;
  return <div role="treeitem" tabIndex={current === id ? 0 : -1} title={item.tooltip}
    aria-level={depth + 1} aria-expanded={open} aria-selected={selected.has(id)}
    className={`row ${contextValue}${active ? ' active' : ''}${id === drag.drop ? ' drop' : ''}`}
    style={{ '--depth': depth } as CSSProperties} data-id={id} data-parent={parent}
    data-vscode-context={rowContext(item, state)}
    onFocus={() => setCursor(id)} onKeyDown={event => navigate(event, index, state)}
    onClick={event => {
      if (event.target instanceof Element && event.target.closest('button, label')) return;
      if (draggable(item) && (event.ctrlKey || event.metaKey || event.shiftKey)) select(id, event);
      else if (open === undefined) {
        if (member) select(id, event);
        vscode.postMessage({ type: 'open', id });
      } else expand(id);
    }}>
    <RowLabel item={item} member={member} open={open} hasSubfolders={preview?.some(row => row.contextValue === 'folder')} dragStart={drag.dragStart} />
    <RowDescription state={state} item={item} />
    {contextValue === 'folder' && <FolderControls id={id} label={label} checked={checked.has(id)} mixed={mixed.has(id)}
      toggle={() => toggle(id)} />}
    {showLogos && <div className="folder-logos">
      {preview.map(child => <button key={child.id} aria-label={'Open ' + child.label}
        title={'extensionId' in child ? child.label + ' · ' + child.description : 'Open ' + child.label}
        onClick={() => child.contextValue === 'folder' ? expand(id, child.id) : vscode.postMessage({ type: 'open', id: child.id })}>
        <Icon name={child.icon} />
      </button>)}
    </div>}
  </div>;
}

function RowLabel({ item, member, open, hasSubfolders, dragStart }: {
  item: SidebarRow; member: boolean; open?: boolean; hasSubfolders?: boolean; dragStart: View['drag']['dragStart'];
}) {
  const icon = item.icon === 'folder' && hasSubfolders ? 'folder-code' : item.icon;
  return <>
    {!member && <span className="arrow">{open !== undefined && <Icon name="arrow" />}</span>}
    <span className="entry" draggable={draggable(item)} onDragStart={event => dragStart(event, item)}>
      <Icon name={open && icon === 'folder' ? 'folder-opened' : icon} />
      <span className="label">{item.label}</span>
    </span>
  </>;
}

function FolderActions({ rows, checked, setTree }: View) {
  const folders = rows.filter(row => row.contextValue === 'folder');
  if (!folders.length) return null;

  function checkAll(enabled: boolean) {
    // Include collapsed folders and folders hidden by the current search.
    const ids = enabled ? folders.map(folder => folder.id) : [];
    setTree(previous => ({ ...previous, checked: new Set(ids) }));
  }
  return <div className="actions folder-actions" role="group" aria-label="All folders" data-vscode-context='{"webviewSection":"controls"}'>
    <span role="status">{checked.size}/{folders.length} checked</span>
    <button disabled={checked.size === folders.length} title="Check every folder, including hidden folders, then click Apply"
      onClick={() => checkAll(true)}>Enable all</button>
    <button disabled={!checked.size} title="Clear every folder, including hidden folders, then click Apply"
      onClick={() => checkAll(false)}>Disable all</button>
  </div>;
}

export function FolderTree({ state, disabled }: { state: View; disabled: boolean }) {
  const { rows, checked, stale, visible, folderIds, changed, results, query, searchInput, search, discard } = state;
  useShortcuts(state, disabled);
  const previews = useMemo(() => folderPreviews(rows), [rows]);
  const applyLabel = checked.size ? `Apply (${checked.size})` : 'Apply (all off)';
  return <>
    <div className="extension-search" role="search" data-vscode-context='{"webviewSection":"controls","preventDefaultContextMenuItems":false}'
      onPointerDown={event => event.stopPropagation()}>
      <Icon name="search" />
      <input ref={searchInput} type="search" aria-label="Search extensions" placeholder="Search extensions"
        aria-controls="extension-tree" title="Search installed extensions by name, ID or tag" spellCheck={false}
        value={query} onChange={event => search(event.target.value)} onKeyDown={event => {
          if (event.nativeEvent.isComposing || (event.key !== 'ArrowDown' && event.key !== 'Enter')) return;
          const first = results && visible.find(row => 'extensionId' in row);
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            focusRow(first?.id ?? visible[0]?.id);
          } else if (first) rowElement(first.id)?.click();
        }} />
      {results && <span role="status" aria-label={`${results.count} matching extensions`}>{results.count}</span>}
      {query && <button aria-label="Clear search" title="Clear search (Esc)" onClick={() => search('')}><Icon name="close" /></button>}
    </div>
    <FolderActions {...state} />
    {results?.count === 0 && <div className="no-results" role="status">No matching extensions</div>}
    <div id="extension-tree" role="tree" aria-label="Extension Folders" aria-multiselectable="true" className={stale ? 'stale' : undefined}
      data-vscode-context={JSON.stringify({ folderIds })}>
      {visible.map((item, index) => <TreeRow key={item.id} state={state} index={index} preview={previews.get(item.id)} />)}
    </div>
    {stale && !changed && <div className="stale-notice" role="status">Enabled extensions differ from your saved checks.</div>}
    <div id="actions" className="actions" hidden={!changed && !stale} data-vscode-context='{"webviewSection":"controls"}'>
      <button id="apply" className="primary" onClick={() => vscode.postMessage({ type: 'apply', ids: rows.filter(row => checked.has(row.id)).map(row => row.id) })}>
        {changed ? applyLabel : 'Reapply'}
      </button>
      <button id="cancel" className="secondary" hidden={!changed} onClick={discard}>Cancel</button>
    </div>
  </>;
}
