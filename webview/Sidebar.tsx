import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { GroupChoices, GroupClosed, IconChoices, ProfilePreview, ProfilesUpdate, SidebarUpdate } from '../src/sidebar/messages';
import { IconPicker } from './IconPicker';
import { Icon } from './Icon';
import { Menu } from './Menu';
import { Profiles } from './Profiles';
import type { SettingsUpdate } from '../src/profiles/settings';
import { hasTwoTechnologies } from '../src/folders/tags';
import { refreshTree } from '../src/sidebar/tree';
import { FolderTree, useFolderTree } from './FolderTree';
import { vscode } from './vscode';

const root = document.getElementById('root')!;
const profileKey = root.dataset.profile!;
const pending = root.dataset.pending === 'true';

function useSidebar() {
  const folders = useFolderTree(profileKey);
  const { setTree, restoreFocus, marquee: { cancel } } = folders;
  const [picker, setPicker] = useState<IconChoices>();
  const [review, setReview] = useState<GroupChoices>();
  const [profiles, setProfiles] = useState<ProfilesUpdate>();
  const [preview, setPreview] = useState<ProfilePreview>();
  const [settings, setSettings] = useState<SettingsUpdate>();
  const [managing, setManaging] = useState(false);

  useEffect(() => {
    function receive({ data }: MessageEvent<SidebarUpdate | IconChoices | ProfilePreview | ProfilesUpdate | SettingsUpdate | GroupChoices | GroupClosed>) {
      if ('type' in data) {
        if (data.type === 'profilePreview') return setPreview(data);
        if (data.type === 'profiles') {
          setPreview(undefined);
          return setProfiles(data);
        }
        if (data.type === 'settings') return setSettings(data);
        if (data.type === 'groupClosed') {
          document.getElementById('organize')?.focus();
          return setReview(current => current?.token === data.token ? undefined : current);
        }
        cancel.current?.();
        if (data.type === 'icons') return setPicker(data);
        setManaging(false);
        return setReview(data);
      }
      setPreview(undefined);
      cancel.current?.();
      restoreFocus.current = !!document.activeElement?.closest('.row, #actions');
      setTree(previous => refreshTree(previous, data));
    }
    // Listen before sending ready so the first update from the host cannot be missed.
    window.addEventListener('message', receive);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', receive);
  }, [cancel, restoreFocus, setTree]);

  function closeReview(names?: string[]) {
    if (!review) return;
    vscode.postMessage({ type: 'group', token: review.token, names });
    // Keep choices visible until the host accepts the submission. Cancel closes immediately.
    if (names) return;
    setReview(undefined);
    document.getElementById('organize')?.focus();
  }

  useEffect(() => {
    if (!review || managing || picker) return;
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) closeReview();
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  });

  return { folders, picker, setPicker, review, closeReview, profiles, preview, settings, managing, setManaging };
}

function Sidebar() {
  const { folders, picker, setPicker, review, closeReview, profiles, preview, settings, managing, setManaging } = useSidebar();
  const { rows, marquee: { start, rectangle }, drag: { dragOver, endDrag } } = folders;
  const list = profiles?.profiles ?? [];
  const profile = list.find(p => p.active);
  const navigation = <nav className="profile-nav" aria-label="Extension Folders" data-vscode-context='{"webviewSection":"controls"}'>
      <button aria-pressed={!managing} onClick={() => { closeReview(); setManaging(false); }}>Folders</button>
      <button aria-pressed={managing} onClick={() => {
        if (pending) return vscode.postMessage({ type: 'manageProfiles' });
        closeReview();
        setManaging(true);
      }}>Profiles</button>
      {managing ? <button className="new-profile" aria-label="New profile" title="New profile"
        onClick={() => vscode.postMessage({ type: 'createProfile' })}><Icon name="add" /><span>New profile</span></button> :
      <button className="quick-switch" title="Switch VS Code profile"
        aria-label={profile ? 'Switch VS Code profile, current profile ' + profile.name : 'Switch VS Code profile'}
        popoverTarget="profile-menu" aria-haspopup="menu">
        <Icon name={profile?.icon ?? 'account'} /><span className="label">{profile?.name ?? 'Switch'}</span><Icon name="arrow" />
      </button>}
      <ProfileMenu profiles={list} />
    </nav>;
  if (pending) return <div className="sidebar" data-vscode-context='{"webviewSection":"controls"}'>
    {navigation}
    <section className="profiles">
      <strong>Some extensions are still paused</strong>
      <p>The previous profile paused extensions in this window. Reopen the workspace to load the full list before editing folders.</p>
      <button className="primary" onClick={() => vscode.postMessage({ type: 'finishProfileSwitch' })}>Finish profile switch</button>
    </section>
  </div>;
  return <div className="sidebar" onPointerDown={managing || review ? undefined : start} onDragOver={dragOver} onDrop={dragOver} onDragEnd={endDrag}>
    {managing ? <Profiles navigation={navigation} info={profiles} rows={rows} data={settings} preview={preview}
      showFolders={() => setManaging(false)} /> : <>
    {navigation}
    <div className="actions tools" role="group" aria-label="Folder actions" data-vscode-context='{"webviewSection":"controls"}'>
      <button className="primary" onClick={() => { closeReview(); vscode.postMessage({ type: 'create' }); }}>
        <Icon name="add" />New Folder
      </button>
      <button id="organize" className="secondary" title="Review related folders and uncategorized extensions"
        aria-pressed={!!review} onClick={() => review ? closeReview() : vscode.postMessage({ type: 'organize' })}>
        <Icon name="sparkle" />Organize
      </button>
    </div>
    {review ? <GroupReview key={review.token} review={review} close={closeReview}
      unassigned={rows.some(row => row.contextValue === 'unfiled')} /> : <FolderTree state={folders} disabled={!!picker} />}
    </>}
    <div ref={rectangle} className="marquee" hidden />
    {picker && <IconPicker choices={picker} onClose={() => setPicker(undefined)} onPick={icon => {
      vscode.postMessage({ type: 'setIcon', id: picker.id, icon, previous: picker.current });
      setPicker(undefined);
    }} />}
  </div>;
}

function GroupReview({ review, close, unassigned }: {
  review: GroupChoices; close: (names?: string[]) => void; unassigned: boolean;
}) {
  const all = review.groups.flatMap(g => g.children);
  const [selected, setSelected] = useState(() => new Set(all.filter(f => f.picked).map(f => f.name)));
  const [showSkipped, setShowSkipped] = useState(false);
  const skipped = all.filter(f => f.skipped).length;
  const groups = review.groups.map(g => {
    const folders = g.children.filter(f => showSkipped || !f.skipped || selected.has(f.name));
    const chosen = folders.filter(f => selected.has(f.name));
    const existing = hasTwoTechnologies(folders.filter(f => f.parent));
    const invalid = (existing || chosen.length > 0) && !hasTwoTechnologies(chosen);
    return { name: g.name, folders, chosen, existing, invalid };
  }).filter(g => g.folders.length >= 2 || g.chosen.length);
  const [first] = useState(() => groups.find(g => !g.existing && g.chosen.length)?.name);

  function check(names: string[], include: boolean) {
    const next = new Set(selected);
    for (const name of names) {
      if (include) next.add(name);
      else next.delete(name);
    }
    setSelected(next);
  }

  return <section className="group-review" aria-label="Review folder groups" data-vscode-context='{"webviewSection":"controls"}'>
    {unassigned && <button className="review-link" onClick={() => {
      close();
      vscode.postMessage({ type: 'organize', uncategorized: true });
    }}>Organize Uncategorized…</button>}
    {!!skipped && <button className="review-link" aria-pressed={showSkipped} onClick={() => setShowSkipped(!showSkipped)}>
      {showSkipped ? 'Hide' : 'Show'} skipped ({skipped})
    </button>}
    {groups.map(({ name, folders, chosen, existing, invalid }) => {
      const defaults = folders.filter(f => !f.optional);
      const optionalPair = !hasTwoTechnologies(defaults);
      let summary = optionalPair ? 'Optional group' : 'Skipped';
      if (invalid) summary = 'Choose at least two technologies';
      else if (chosen.length) {
        const count = new Set(chosen.flatMap(f => f.extensions)).size;
        summary = `${chosen.length} folders · ${count} ${count === 1 ? 'extension' : 'extensions'}`;
      }
      return <details key={name} open={name === first || groups.length === 1 || (showSkipped && folders.some(f => f.skipped))}>
        <summary>
          <strong><Icon name="arrow" /><Icon name="folder" />{name}</strong>
          <span aria-live="polite" className={invalid ? 'warning' : undefined}>{summary}</span>
          <div className="preview-icons" aria-hidden="true">
            {chosen.map(f => <Icon key={f.name} name={f.icon ?? 'folder'} />)}
            {folders.filter(f => f.optional && !selected.has(f.name)).map(f => <small key={f.name}>+ {f.name} optional</small>)}
          </div>
        </summary>
        {folders.map(f => <label key={f.name}>
          <Icon name={f.icon ?? 'folder'} />{f.renameTo ? f.name + ' → ' + f.renameTo : f.name}
          {(f.optional || f.skipped) && <small>{f.optional ? 'Optional' : 'Skipped'}</small>}
          <input type="checkbox" checked={selected.has(f.name)} onChange={e => check([f.name], e.target.checked)} />
        </label>)}
        {!existing && <button className="review-link" onClick={() => check(
          (chosen.length || optionalPair ? folders : defaults).map(f => f.name), !chosen.length)}>
          {chosen.length ? 'Skip group' : 'Select group'}
        </button>}
      </details>;
    })}
    <div className="actions">
      <button className="primary" disabled={groups.some(g => g.invalid)} onClick={() => close([...selected])}>
        {selected.size ? 'Group folders' : 'Save choices'}
      </button>
      <button className="secondary" onClick={() => close()}>Cancel</button>
    </div>
  </section>;
}

function ProfileMenu({ profiles }: { profiles: ProfilesUpdate['profiles'] }) {
  return <Menu id="profile-menu" label="Switch VS Code profile" onOpen={() => vscode.postMessage({ type: 'profiles' })}>
    {profiles.length ? profiles.map(p => <button key={p.id} role="menuitemradio" aria-checked={p.active}
      tabIndex={-1} title={p.name} popoverTarget="profile-menu" popoverTargetAction="hide"
      onClick={() => { if (!p.active) vscode.postMessage({ type: 'switchProfile', id: p.id }); }}>
      <Icon name={p.icon ?? 'account'} />
      <span className="label">{p.name}</span>
      {p.active && <Icon name="check" />}
    </button>) : <button role="menuitem" tabIndex={-1} popoverTarget="profile-menu" popoverTargetAction="hide"
      onClick={() => vscode.postMessage({ type: 'switchProfile' })}>Open VS Code profile picker…</button>}
  </Menu>;
}

createRoot(root).render(<Sidebar />);
