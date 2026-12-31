import { Box, Text } from 'ink';
import type { Reply } from '../src/cli/connection';
import { label, type MarketplaceData } from '../src/cli/marketplace';
import { indexFolders, type Library } from '../src/folders/library';
import { Details, Results } from './Marketplace';

type Status = { selected: string[]; paused: string[]; stale: boolean; canUndo: boolean };
type Inventory = Pick<Library, 'folders' | 'presets'> & { uncategorized: string[] };
type Workspace = { profile?: string; workspace: string } & (
  | ({ command: 'list' } & Inventory & Status)
  | ({ command: 'status' } & Status)
  | { command: 'activate' | 'enable' | 'install' | 'add' | 'create' | 'restore' | 'undo'; dryRun: boolean; pending?: boolean }
);

function Folders({ folders, presets, uncategorized, selected, width }: Inventory & Status & { width: number }) {
  const index = indexFolders(folders);
  const guides = new Map<string, string>();
  return <Box flexDirection="column" marginBottom={1}>
    {folders.map(folder => {
      const { name, extensions, parent } = folder;
      const guide = parent ? guides.get(parent) ?? '' : '';
      const last = index.children.get(parent)?.at(-1) === folder;
      const prefix = parent ? guide + (last ? '└─ ' : '├─ ') : '';
      guides.set(name, parent ? (guide + (last ? '   ' : '│  ')).slice(-Math.floor(width / 2)) : '');
      const checked = selected.includes(name);
      return <Box key={name} flexDirection="column">
        <Text>
          <Text dimColor>{prefix}</Text>
          <Text color={checked ? 'green' : undefined} dimColor={!checked}>{checked ? '✓ ' : '○ '}</Text>
          <Text color="magenta" bold={!parent}>{label(name)}</Text>
          <Text dimColor>  {index.members(folder).length}</Text>
        </Text>
        {extensions.length > 0 && <Box paddingLeft={prefix.length + 2}><Text dimColor>{extensions.join('  ')}</Text></Box>}
      </Box>;
    })}
    {uncategorized.length > 0 && <Text><Text bold>Uncategorized  </Text>{uncategorized.join('  ')}</Text>}
    {presets.map(p => <Text key={p.name}><Text color="cyan">Preset · {label(p.name)}  </Text>{p.folders.map(label).join(', ')}</Text>)}
  </Box>;
}

function Help({ text, width }: { text: string; width: number }) {
  const minInlineWidth = 77;
  return <Box flexDirection="column">
    {text.split('\n').map((line, i) => {
      if (!line) return <Box key={i} height={1} />;
      const [usage, description] = line.trim().split(/ {2,}|(?<=\]) /);
      if (line.startsWith('  ')) return <Text key={i}>
        <Text color="cyan">{usage}</Text>{description && (width < minInlineWidth ? '\n  ' + description : line.trim().slice(usage.length))}
      </Text>;
      return <Text key={i} bold={i === 0 || line === 'Search options'}>{line}</Text>;
    })}
  </Box>;
}

export function Output({ reply, width }: { reply: Reply; width: number }) {
  const data = reply.data as MarketplaceData | Workspace | { help: string };
  if ('help' in data) return <Help text={data.help} width={width} />;
  if (data.command === 'search') return <Results data={data} width={width} />;
  if (data.command === 'info') return <Details item={data} preRelease={'preRelease' in reply && !!reply.preRelease} width={width} />;

  const heading = data.command === 'list' ? data.folders.length + ' folders' : 'ef ' + data.command;
  return <Box flexDirection="column">
    <Box marginBottom={1} flexDirection="column">
      <Text bold><Text color="cyan">{label(data.profile) || 'Workspace'}</Text>  ·  {heading}</Text>
      <Text dimColor>{label(data.workspace)}</Text>
    </Box>
    {data.command === 'list' && <Folders {...data} width={width} />}
    {data.command === 'status' || data.command === 'list' ? <>
      <Text><Text color="green" bold>Checked  </Text>{data.selected.map(label).join(', ') || 'none'}</Text>
      <Text><Text color="yellow" bold>Paused   </Text>{data.paused.join(', ') || 'none'}</Text>
      {data.stale && <Text color="yellow">The applied selection is out of date. Review it before switching.</Text>}
      {data.canUndo && <Text dimColor>Undo the last switch with ef undo</Text>}
    </> : <Changes text={reply.text} preview={data.dryRun} pending={data.pending} />}
  </Box>;
}

function Changes({ text, preview, pending }: { text: string; preview: boolean; pending?: boolean }) {
  // The host prefixes the plain reply with the workspace shown above.
  const lines = text.slice(text.indexOf('\n') + 1).split('\n');
  return <Box flexDirection="column">
    {lines.map((line, i) => {
      const [action, ...values] = label(line).split(': ');
      const warn = action === 'Pause' || /reopen/i.test(action) || (i === 0 && (preview || pending));
      return <Text key={i}>
        <Text bold color={warn ? 'yellow' : 'green'}>{i === 0 && (warn ? '◇ ' : '✓ ')}{action}</Text>
        {values.length > 0 && '  ' + values.join(': ')}
      </Text>;
    })}
  </Box>;
}
