import assert from 'node:assert/strict';
import test from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { help } from '../src/cli/args';
import type { Reply } from '../src/cli/connection';

async function output(data: object, width = 80, text = '') {
  const { format } = await import('../terminal/index.mjs');
  const reply: Reply = { data, text };
  const value = stripVTControlCharacters(format(reply, width));
  for (const line of value.split('\n')) assert.ok(line.length <= width || line === item.url, line);
  return value;
}

const item = {
  name: 'Python', id: 'ms-python.python', publisher: 'Microsoft', verified: true, installed: true,
  rating: 4.22, ratingCount: 642, installs: 250670711, downloads: 3693255,
  url: 'https://marketplace.visualstudio.com/items?itemName=ms-python.python'
};

test('Ink search aligns wide columns and stacks metrics in narrow terminals', async () => {
  const search = { command: 'search', query: 'python\n\x1b[31m', sort: 'installs',
    results: [{ ...item, name: 'A long title '.repeat(10) }, { ...item, id: 'demo.tool', rating: null }] };
  const wide = await output(search);
  assert.match(wide, /Extension +Stars +Installs +Downloads +Ratings/);
  assert.match(wide, /… +◆ +★ 4\.22 +250\.7M/);
  assert.match(wide, /ms-python\.python +✓ Installed/);
  const narrow = await output(search, 36);
  assert.doesNotMatch(narrow, /Extension +Stars/);
  assert.match(narrow, /★ 4\.22/);
  assert.match(narrow, /250\.7M installs/);
  assert.match(narrow, /3\.7M downloads/);
  assert.match(narrow, /✓ Installed/);
  assert.match(await output({ ...search, results: [] }), /No matches/);
});

test('Ink details preserve exact totals and distinguish missing metadata from zero', async () => {
  const details = { ...item, command: 'info', version: '1.0', license: 'MIT', lastUpdated: '2026-02-01' };
  assert.match(await output({ ...details, preRelease: true }), /1\.0 \(pre-release\)/);
  const wide = await output(details, 100);
  assert.doesNotMatch(wide, /pre-release/);
  for (const field of ['Python', '◆ Verified', item.url, '★★★★☆  4.22', '250,670,711 installs', '2026-02-01', 'MIT']) {
    assert.ok(wide.includes(field), field);
  }
  const narrow = await output({ ...details, installed: null, rating: null, downloads: 0, license: null }, 36);
  assert.match(narrow, /Not in local list/);
  assert.ok(narrow.endsWith(item.url));
  assert.match(narrow, /Unrated/);
  assert.match(narrow, /0 downloads/);
  assert.match(narrow, /License +Unknown/);
});

test('Ink folder tree preserves shared counts, checks, presets, warnings and undo', async () => {
  const tree = await output({
    command: 'list', profile: 'Work', workspace: '/example', selected: ['React'], paused: ['demo.test'],
    stale: true, canUndo: true, uncategorized: ['demo.loose'], presets: [{ name: 'UI', folders: ['React'] }],
    folders: [
      { name: 'Web', extensions: [] },
      { name: 'React', parent: 'Web', extensions: ['demo.shared'] },
      { name: 'Vue', parent: 'Web', extensions: ['demo.shared'] }
    ]
  });
  for (const line of ['○ Web  1', '├─ ✓ React', '└─ ○ Vue', 'demo.loose', 'Preset · UI', 'demo.test', 'out of date', 'ef undo']) {
    assert.ok(tree.includes(line), line);
  }
});

test('Ink keeps the preview and reopen warning visible and wraps help on narrow screens', async () => {
  const data = { workspace: '/app', command: 'activate', dryRun: true };
  const text = '/app\nPreview · Checked: React\nPause: demo.tool\nVS Code will reopen this workspace.';
  const preview = await output(data, 48, text);
  assert.match(preview, /◇ Preview · Checked +React/);
  assert.match(preview, /Pause +demo.tool/);
  assert.match(preview, /VS Code will reopen this workspace/);
  assert.match(await output({ help }, 48), /install <id\.\.\.> \[--folder <name>\]\n +Ask VS Code/);
});
