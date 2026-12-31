import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCli } from '../src/cli/args';

test('ef accepts global flags, multiple names, subfolders and extension IDs', () => {
  assert.deepEqual(parseCli(['--workspace', '/my app', 'activate', 'React', 'Editor Tools', '--json', '--dry-run']), {
    command: 'activate', args: ['React', 'Editor Tools'], workspace: '/my app', folder: undefined,
    parent: undefined, dryRun: true, json: true
  });
  assert.equal(parseCli(['create', '--parent=Web', '--', '-New']).parent, 'Web');
  assert.equal(parseCli(['add', 'a.one', 'b.two', '--folder', 'React']).folder, 'React');
  assert.equal(parseCli(['install', 'a.one']).folder, undefined);
  for (const argv of [[], ['-h'], ['help'], ['activate', '--help']]) assert.equal(parseCli(argv).command, 'help');
});

test('ef accepts multiword Marketplace searches, filters and a single extension ID', () => {
  const search = parseCli(['--json', 'search', 'react', 'native', '--verified', '--sort=installs', '--min-rating', '4.5']);
  assert.equal(search.command, 'search');
  assert.deepEqual(search.args, ['react', 'native']);
  assert.equal(search.json, true);
  assert.equal(search.sort, 'installs');
  assert.equal(search.minRating, 4.5);
  assert.equal(search.verified, true);
  const defaults = parseCli(['search', 'rust']);
  assert.equal(defaults.command, 'search');
  assert.equal(defaults.sort, 'relevance');
  assert.equal(defaults.minRating, undefined);
  assert.equal(defaults.verified, false);
  assert.deepEqual(parseCli(['info', 'ms-python.python', '--workspace', '/my app']).args, ['ms-python.python']);
});

test('ef rejects unknown commands, wrong arity, blank values and conflicting options', () => {
  for (const argv of [
    ['constructor'], ['activate'], ['enable', ' '], ['create', 'One', 'Two'], ['restore', 'Python'],
    ['undo', '--force'], ['status', '--dry-run'], ['list', '--workspace', ''], ['list', '--workspace=a', '--workspace=b'],
    ['create', 'Web', '--folder', 'A'], ['install', 'a.one', '--parent', 'B'], ['install', '--folder', 'Web'],
    ['add', 'a.one'], ['add', 'a.one', '--folder', ' '], ['add', 'a.one', '--folder', 'A', '--folder', 'B'],
    ['info'], ['info', 'python'], ['info', 'a.one', 'b.two'], ['info', 'a.one', '--dry-run'], ['info', 'a.one', '--verified'],
    ['search'], ['search', ' '], ['search', 'css', '--dry-run'], ['search', 'css', '--sort=bad'],
    ['search', 'css', '--verified', '--verified'], ['search', 'css', '--sort=updated', '--sort=rating'],
    ['search', 'css', '--min-rating=0', '--min-rating=5'], ['list', '--min-rating=3'], ['status', '--sort=rating'],
    ...['', ' ', '-1', '5.1', '0x4', 'NaN', '4 stars'].map(n => ['search', 'css', '--min-rating=' + n]),
    ['list', null as never]
  ]) assert.throws(() => parseCli(argv), JSON.stringify(argv));
});
