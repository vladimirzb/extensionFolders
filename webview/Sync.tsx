import type { SyncAction } from '../src/profiles/registry';
import { Icon } from './Icon';
import { Menu } from './Menu';

type Props = { name: string; send: (action: SyncAction) => void };

export function SyncMenu({ name, send, details }: Props & { details: () => void }) {
  function item(icon: string, label: string, action: SyncAction | 'details') {
    return <button role="menuitem" tabIndex={-1} popoverTarget="sync-menu" popoverTargetAction="hide"
      onClick={() => action === 'details' ? details() : send(action)}>
      <Icon name={icon} />{label}
    </button>;
  }
  return <>
    <button className="sync-trigger" aria-label="Sync & backup" title="Sync & backup"
      popoverTarget="sync-menu" aria-haspopup="menu">
      <Icon name="cloud" /><Icon name="arrow" />
    </button>
    <Menu id="sync-menu" label="Sync & backup">
      <h3>VS Code Settings Sync</h3>
      {item('sync', 'Sync now', 'syncNow')}
      {item('configure', 'Configure sync…', 'configure')}
      {item('history', 'Show synced data', 'showSyncedData')}
      <h3>{name} · Folder layout</h3>
      {item('download', 'Export folders…', 'export')}
      {item('upload', 'Import folders…', 'import')}
      <hr />
      {item('info', 'Sync details', 'details')}
    </Menu>
  </>;
}

export function SyncDetails({ name, send, saved }: Props & { saved: boolean }) {
  return <div className="sync-details">
    <h3>Sync &amp; backup</h3>
    <div className="profile-card">
      <strong><Icon name="cloud" />VS Code Settings Sync</strong>
      <small>Sync the data you choose across devices and profiles.</small>
      <div className="sync-actions">
        <button className="primary" onClick={() => send('syncNow')}><Icon name="sync" />Sync now</button>
        <button className="secondary" onClick={() => send('configure')}>Configure…</button>
      </div>
      <button className="link" onClick={() => send('showSyncedData')}><Icon name="history" />Show synced data<Icon name="external" /></button>
      <div className="profile-bar">
        <button className="link" onClick={() => send('turnOn')}>Set up sync…</button>
        <button className="link" onClick={() => send('manage')}>Manage sync…</button>
      </div>
    </div>
    <h4>{name} · Folder layout</h4>
    <strong><Icon name="cloud" />{saved ? 'Included in layout sync' : 'Generated locally'}</strong>
    <small>{saved ? 'Folders, extension assignments, icons and presets' :
      'Edit your folders once to include the layout in Settings Sync.'}</small>
    <strong><Icon name="device" />Kept on this device</strong>
    <small>Checked folders, paused tools, pinned controls and sort order</small>
    <h4>Manual backup</h4>
    <div className="sync-actions">
      <button className="secondary" onClick={() => send('export')}><Icon name="download" />Export JSON…</button>
      <button className="secondary" onClick={() => send('import')}><Icon name="upload" />Import JSON…</button>
    </div>
  </div>;
}
