import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ProfilePreview, ProfilesUpdate, SidebarRow } from '../src/sidebar/messages';
import type { Setting, SettingsAction, SettingsUpdate } from '../src/profiles/settings';
import { Icon } from './Icon';
import { vscode } from './vscode';
import type { SyncAction } from '../src/profiles/registry';
import { SyncDetails, SyncMenu } from './Sync';

type Send = (action: SettingsAction) => void;
const minFontSize = 6;
const maxFontSize = 100;
const defaultFontSize = 14;
const defaultTabSize = 4;
const logoLimit = 5;
const labels = new Map([['afterDelay', 'After delay'], ['onFocusChange', 'On focus change'], ['onWindowChange', 'On window change']]);
function display({ key, value }: Pick<Setting, 'key' | 'value'>) {
  if (value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (key === 'editor.fontSize') return value + ' px';
  if (key === 'editor.tabSize' && typeof value === 'number') return value + (value === 1 ? ' space' : ' spaces');
  if (typeof value !== 'string') return '';
  return labels.get(value) ?? value.charAt(0).toUpperCase() + value.slice(1);
}

function example(name: string) {
  if (/python/i.test(name)) return { file: 'total.py', code: ['def sum(a, b):', '\tresult = a + b', '\treturn result'] };
  if (/rust/i.test(name)) return { file: 'total.rs', code: ['fn sum() -> u8 {', '\t2 + 1', '}'] };
  return { file: 'total.ts', code: ['function sum() {', '\treturn 2 + 1;', '}'] };
}

function tokenClass(part: string) {
  if (part === 'sum') return 'function';
  return /^\d/.test(part) ? 'number' : 'keyword';
}

function Preview({ settings, name }: { settings: Setting[]; name: string }) {
  const [json, setJson] = useState(false);
  const values = Object.fromEntries(settings.filter(s => s.value !== undefined).map(s => [s.key, s.value]));
  const { file, code } = example(name);
  const lines = values['editor.lineNumbers'];
  function lineNumber(i: number) {
    if (lines === 'relative') return i || 1;
    if (lines === 'interval' && i) return '';
    return i + 1;
  }
  const size = Math.min(maxFontSize, Math.max(minFontSize, Number(values['editor.fontSize']) || defaultFontSize));
  return <div className="editor-preview">
    <div className="profile-bar">
      <button aria-pressed={!json} onClick={() => setJson(false)}>{file}</button>
      <button aria-pressed={json} onClick={() => setJson(true)}>{'{}'} settings.json</button>
      <small>Preview</small>
    </div>
    {json ? <pre className="json-preview">{JSON.stringify(values, null, 2)}</pre> :
      <pre style={{ fontSize: size, tabSize: Number(values['editor.tabSize']) || defaultTabSize }}>
        {code.map((line, i) => <div key={i}>
          {lines !== 'off' && <span className="line-number">{lineNumber(i)}</span>}
          {line.split(/(function|fn|def|return|sum|\d+)/g).map((part, n) => n % 2
            ? <span key={n} className={tokenClass(part)}>{part}</span> : part)}
        </div>)}
      </pre>}
  </div>;
}

type Summary = NonNullable<ProfilePreview['summary']>;
type Tool = Summary['extensions'][number];
type Profile = ProfilesUpdate['profiles'][number];

function profileLogo(profile: Profile, summary?: Summary) {
  return summary?.extensions.find(tool => tool.label === profile.name)?.icon ?? profile.icon ?? 'account';
}

function counts(extensions: number, folders?: number) {
  const prefix = folders === undefined ? '' : folders + (folders === 1 ? ' folder · ' : ' folders · ');
  return prefix + extensions + (extensions === 1 ? ' extension' : ' extensions');
}

function summaryValues(summary: Summary) {
  return [summary.theme, display({ key: 'editor.fontSize', value: summary.fontSize }),
    display({ key: 'editor.tabSize', value: summary.tabSize })];
}

function ProfileGroups({ summary }: { summary: Summary }) {
  const labels = new Map(summary.extensions.map(ext => [ext.id, ext.label]));
  const values = summaryValues(summary).filter(Boolean);
  return <>
    {!!values.length && <small>{values.join(' · ')}</small>}
    {summary.automatic && !!labels.size && <small>Grouped by tags</small>}
    {!labels.size && <small>No extensions installed</small>}
    {summary.groups.map(group => <div key={group.name} className="profile-group">
      <Icon name={group.icon} /><strong>{group.name}</strong><small>{group.ids.length}</small>
      <small>{group.ids.map(id => labels.get(id) ?? id).join(', ')}</small>
    </div>)}
  </>;
}

function Differences({ active, target, summary, current, settings }: {
  active?: Profile; target: Profile; summary: Summary; current: Map<string, Tool>; settings: Setting[];
}) {
  const name = active?.name ?? 'Current profile';
  const other = new Map(summary.extensions.map(ext => [ext.id, ext]));
  const before = ['workbench.colorTheme', 'editor.fontSize', 'editor.tabSize'].map(key => {
    const setting = settings.find(s => s.key === key);
    if (key === 'workbench.colorTheme') return setting?.value;
    return setting && display(setting);
  });
  const after = summaryValues(summary);
  function group(title: string, icon: string | undefined, tools: Tool[]) {
    return <div className="profile-diff">
      <strong><Icon name={icon ?? 'account'} />{title}<small>{tools.length}</small></strong>
      <div>{tools.map(tool => <span key={tool.id} title={tool.id}>
        {tool.icon && tool.icon !== 'extensions' && <Icon name={tool.icon} />}{tool.label}
      </span>)}{!tools.length && <small>None</small>}</div>
    </div>;
  }
  return <>
    {group('Only in ' + target.name, profileLogo(target, summary), [...other.values()].filter(ext => !current.has(ext.id)))}
    {group('In both profiles', 'check', [...current.values()].filter(ext => other.has(ext.id)))}
    {group('Only in ' + name, active?.icon, [...current.values()].filter(ext => !other.has(ext.id)))}
    <table aria-label="Profile settings">
      <thead><tr><th></th><th>{name}</th><th>{target.name}</th></tr></thead>
      <tbody>{['Theme', 'Font size', 'Tab size'].map((key, i) => <tr key={key}>
        <th scope="row">{key}</th><td>{before[i] || '—'}</td>
        <td className={after[i] && after[i] !== before[i] ? 'changed' : undefined}>{after[i] || '—'}</td>
      </tr>)}</tbody>
    </table>
  </>;
}

type Props = {
  navigation: ReactNode; info?: ProfilesUpdate; rows: SidebarRow[]; data?: SettingsUpdate; preview?: ProfilePreview;
  showFolders: () => void;
};
type ProfileView = ReturnType<typeof useProfiles>;

function useProfiles({ info, rows, preview }: Props) {
  const [page, setPage] = useState<'home' | 'pins' | 'preview' | 'compare' | 'sync'>('home');
  const [expanded, setExpanded] = useState(true);
  const [previewId, setPreviewId] = useState<string>();
  const section = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const send: Send = action => vscode.postMessage({ type: 'settings', ...action });
  const sync = (action: SyncAction) => vscode.postMessage({ type: 'sync', action });
  const active = info?.profiles.find(p => p.active);
  const others = info?.profiles.filter(p => !p.active) ?? [];
  const target = page === 'home' || page === 'compare' ? others.find(p => p.id === previewId) : undefined;
  if (page === 'compare' && !target) setPage('home');
  const result = target && target.id === preview?.id ? preview : undefined;
  const summary = result?.summary;
  const done = () => {
    setPage('home');
    if (page === 'sync') requestAnimationFrame(() => section.current?.querySelector<HTMLButtonElement>('.sync-trigger')?.focus());
  };
  useEffect(() => {
    vscode.postMessage({ type: 'profiles', settings: true });
    return () => vscode.postMessage({ type: 'profiles', settings: false });
  }, []);
  useEffect(() => {
    if (target) vscode.postMessage({ type: 'profilePreview', id: target.id });
  }, [target, rows]);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !section.current?.contains(document.activeElement)) return;
      if (page === 'home' && target) {
        opener.current?.focus();
        setPreviewId(undefined);
      } else done();
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  });
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    if (page === 'home') opener.current?.focus();
    else section.current?.querySelector('button')?.focus();
  }, [page]);
  useLayoutEffect(() => {
    if (summary) opener.current?.parentElement?.scrollIntoView({ block: 'nearest' });
  }, [summary, page]);

  return { page, setPage, expanded, setExpanded, setPreviewId, section, opener, send, sync, active, others,
    target, result, summary, done };
}

function Settings({ data, view }: { data?: SettingsUpdate; view: ProfileView }) {
  const { page, send, setPage, done } = view;
  const settings = data?.settings ?? [];
  const previewing = page === 'preview';
  return <>
    {settings.filter(s => previewing || s.pinned).map(s => <div className="setting" key={s.key}>
      {previewing && <button className="pin" aria-pressed={s.pinned} aria-label={'Pin ' + s.label}
        title={s.pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
        onClick={() => send({ action: 'pin', key: s.key, pinned: !s.pinned })}><Icon name="pin" /></button>}
      <button className="setting-link" title={'Open ' + s.key + ' in VS Code Settings'}
        onClick={() => send({ action: 'open', key: s.key })}>
        <span className="setting-label">{s.label}
          {s.overridden && <small title="This workspace overrides the profile value">Workspace override</small>}
        </span>
        <span className="setting-value">{display(s) || 'Open'}</span>
        <Icon name="external" />
      </button>
    </div>)}
    <div className="profile-bar">
      {previewing ? <button className="link" onClick={done}>Done</button> :
        <button className="link" onClick={() => setPage('preview')}>More settings <Icon name="arrow" /></button>}
    </div>
  </>;
}

function Compare({ view, target, rows, settings }: { view: ProfileView; target: Profile; rows: SidebarRow[]; settings: Setting[] }) {
  const { active, others, setPreviewId, result, summary } = view;
  const name = active?.name ?? 'Current profile';
  const { folders, tools } = profileContents(rows);
  const current = result?.current
    ? new Map(result.current.map(ext => [ext.id, tools.get(ext.id) ?? ext])) : tools;
  return <div className="profile-compare">
    <h3>Compare profiles</h3>
    <div className="profile-pair">
      <div>
        <small>Active</small>
        <strong><Icon name={active?.icon ?? 'account'} />{name}</strong>
        <small>{counts(current.size, folders.length)}</small>
      </div>
      <Icon name="go" />
      <div>
        <small>Preview</small>
        <strong><Icon name={profileLogo(target, summary)} />
          <select aria-label="Compare with" value={target.id} onChange={event => setPreviewId(event.target.value)}>
            {others.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </strong>
        {summary && <small>{counts(summary.extensions.length, summary.folderCount)}</small>}
      </div>
    </div>
    {summary ? <Differences active={active} target={target} summary={summary} current={current} settings={settings} /> : <PreviewStatus result={result} />}
    <SwitchProfile target={target} />
  </div>;
}

function profileContents(rows: SidebarRow[]) {
  const tools = new Map<string, Tool>();
  for (const row of rows) {
    if ('extensionId' in row) tools.set(row.extensionId, { id: row.extensionId, label: row.label, icon: row.icon });
  }
  return { folders: rows.filter(row => row.contextValue === 'folder'), tools };
}

function SwitchProfile({ target }: { target: Profile }) {
  return <button className="primary" aria-label={'Switch to ' + target.name}
    onClick={() => vscode.postMessage({ type: 'switchProfile', id: target.id })}><Icon name="switch" />Switch to {target.name}</button>;
}

function PreviewStatus({ result }: { result?: ProfilePreview }) {
  return <small role="status">{result ? 'Preview unavailable' : 'Loading profile…'}</small>;
}

function ProfileList({ view, preview, shared }: { view: ProfileView; preview?: ProfilePreview; shared?: boolean }) {
  const { others, target, setPreviewId, opener, result, summary, setPage } = view;
  return <>
    <div className="profile-list">
      <h3>Other profiles</h3>
      {others.map(p => <div key={p.id}>
        <button ref={p === target ? opener : null} className="profile-row" title={p.name} aria-label={'Preview ' + p.name} aria-expanded={p === target}
          onClick={() => setPreviewId(p === target ? undefined : p.id)}>
          <Icon name={profileLogo(p, p === target ? summary : undefined)} />
          <span className="label">{p.name}
            {p.id === preview?.id && preview.summary && <small>{counts(preview.summary.extensions.length, preview.summary.folderCount)}</small>}
          </span>
          <Icon name="arrow" />
        </button>
        {p === target && <div className="profile-preview">
          {summary ? <ProfileGroups summary={summary} /> : <PreviewStatus result={result} />}
          <div className="profile-bar">
            {summary && <button className="link" aria-label="Compare profiles" onClick={() => setPage('compare')}>
              <Icon name="switch" />Compare
            </button>}
            <SwitchProfile target={p} />
          </div>
        </div>}
      </div>)}
      {!others.length && <button onClick={() => vscode.postMessage({ type: 'switchProfile' })}>
        <Icon name="switch" />Switch Profile…
      </button>}
    </div>
    <div className="profile-bar">
      <button onClick={() => vscode.postMessage({ type: 'manageProfiles' })}><Icon name="account" />Manage profiles…</button>
      <button title="Duplicate current profile" onClick={() => vscode.postMessage({ type: 'duplicateProfile' })}><Icon name="copy" />Duplicate</button>
    </div>
    <div className="profile-sharing" aria-live="polite">
      {shared ? <small><Icon name="check" />Extension Folders is available in all profiles</small> :
        <button className="link" onClick={() => vscode.postMessage({ type: 'shareProfile' })}>Use Extension Folders in all profiles</button>}
    </div>
  </>;
}

function Identity({ view, info }: { view: ProfileView; info?: ProfilesUpdate }) {
  const { active, page, sync, setPage } = view;
  const name = active?.name ?? 'Current profile';
  const previewing = page === 'preview';
  return <div className="profile-identity">
    <Icon name={active?.icon ?? 'account'} />
    <div><strong>{name}</strong><span>{previewing ? 'Profile settings' : info?.theme}</span></div>
    <small><Icon name="check" />Active</small>
    {!previewing && <SyncMenu name={name} send={sync} details={() => setPage('sync')} />}
  </div>;
}

function ProfileHome({ view, rows, showFolders, info, preview, data }: Props & { view: ProfileView }) {
  const { expanded, setExpanded, setPage } = view;
  const { folders, tools } = profileContents(rows);
  return <>
    <div className="profile-card">
      <Identity view={view} info={info} />
      <div className="profile-counts">
        <span><Icon name="folder" />{folders.length} {folders.length === 1 ? 'folder' : 'folders'}</span>
        <span><Icon name="extensions" />{tools.size} {tools.size === 1 ? 'extension' : 'extensions'}</span>
      </div>
      <button className="profile-logos" onClick={showFolders}>
        {folders.filter(f => !f.icon.startsWith('folder')).slice(0, logoLimit).map(f => <Icon key={f.id} name={f.icon} />)}
        <span className="link">View folders <Icon name="arrow" /></span>
      </button>
    </div>
    <div className="profile-bar">
      <button className="expand-settings" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <Icon name="arrow" />Profile settings
      </button>
      <button className="link" aria-label="Pin settings" onClick={() => { setExpanded(true); setPage('pins'); }}>
        <Icon name="add" />Pin
      </button>
    </div>
    {expanded && <Settings data={data} view={view} />}
    <ProfileList view={view} preview={preview} shared={info?.shared} />
  </>;
}

export function Profiles(props: Props) {
  const { navigation, info, rows, data } = props;
  const view = useProfiles(props);
  const { page, active, send, sync, section, done, target } = view;
  const settings = data?.settings ?? [];
  const name = active?.name ?? 'Current profile';
  const previewing = page === 'preview';
  return <>
    {page === 'home' && navigation}
    <section ref={section} className="profiles" aria-label="VS Code profiles" data-vscode-context='{"webviewSection":"controls"}'>
      {page !== 'home' && <div className="profile-bar">
        <button onClick={done}><Icon name="back" />Profiles</button>
        {previewing && <button className="link" onClick={() => send({ action: 'json' })}>Open settings.json <Icon name="external" /></button>}
      </div>}
      {page === 'sync' && <SyncDetails name={name} send={sync} saved={!!info?.layoutSaved} />}
      {page === 'compare' && target && <Compare view={view} target={target} rows={rows} settings={settings} />}
      {page === 'pins' && <>
        <h3>Pin settings to the sidebar</h3>
        {settings.map(s => <label key={s.key} className="pin-choice" title={s.key}>
          <input type="checkbox" checked={s.pinned} onChange={event => send({ action: 'pin', key: s.key, pinned: event.target.checked })} />
          {s.label}<small>{display(s)}</small>
        </label>)}
        <button className="link" onClick={() => send({ action: 'pick' })}><Icon name="add" />Pin extension setting…</button>
        <button className="primary" onClick={done}>Done</button>
      </>}
      {previewing && <>
        <Identity view={view} info={info} />
        <Preview settings={settings} name={name} />
        <Settings data={data} view={view} />
      </>}
      {page === 'home' && <ProfileHome {...props} view={view} />}
    </section>
  </>;
}
