import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { listen, request, type Handler } from '../src/cli/connection';

async function fixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'ef-'));
  const dir = join(home, '.extension-folders');
  const servers: Awaited<ReturnType<typeof listen>>[] = [];
  t.after(async () => {
    for (const server of servers) server.dispose();
    await rm(home, { recursive: true, force: true });
  });
  async function open(workspace: string, handle: Handler, roots = [workspace]) {
    servers.push(await listen(dir, workspace, roots, handle));
  }
  return { home, dir, open };
}

function socketTest(name: string, run: (local: Awaited<ReturnType<typeof fixture>>, t: TestContext) => Promise<void>) {
  test(name, async t => {
    try {
      await run(await fixture(t), t);
    } catch (error) {
      const { code, syscall } = error as NodeJS.ErrnoException;
      if (!process.env.CI && code === 'EPERM' && syscall === 'listen') return t.skip('Sandbox denied local socket access.');
      throw error;
    }
  });
}

test('ef explains missing setup and rejects an invalid connection directory', async t => {
  const { home, dir } = await fixture(t);
  await assert.rejects(request(dir, home, ['list']), /Enable CLI/);
  await writeFile(dir, '');
  await assert.rejects(request(dir, home, ['list']), /private directory/);
});

test('ef search and info require a matching VS Code window', async t => {
  const { home } = await fixture(t);
  for (const command of ['search', 'info']) {
    const args = [require.resolve('../src/cli'), command, 'demo.tool', '--json'];
    const result = spawnSync(process.execPath, args, {
      cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home }
    });
    assert.equal(result.status, 1);
    assert.match(JSON.parse(result.stderr).error, /Enable CLI/);
  }
});

socketTest('ef routes only to the closest open workspace and rejects ambiguous roots', async ({ home, dir, open }) => {
  const root = join(home, 'app'), nested = join(root, 'client'), child = join(nested, 'src');
  const file = join(home, 'project.code-workspace');
  const calls: string[] = [];
  const record = (name: string) => async () => {
    calls.push(name);
    return { text: name, data: {} };
  };
  await open(root, record('app'));
  await assert.rejects(request(dir, nested, ['activate', 'React'], { exact: true }), /No open workspace/);
  await assert.rejects(request(dir, join(root, 'closed.code-workspace'), ['undo'], { exact: true }), /No open workspace/);
  await open(nested, record('client'));
  assert.equal((await request(dir, child, ['status'])).text, 'client');
  await assert.rejects(request(dir, root + '-other', ['status']), /No open workspace/);
  await open(file, record('saved'), [nested]);
  await assert.rejects(request(dir, nested, ['activate', 'React']), /Several windows/);
  await assert.rejects(request(dir, child, ['activate', 'React']), /Several windows/);
  assert.equal((await request(dir, nested, ['list'], { exact: true })).text, 'client');
  assert.equal((await request(dir, file, ['list'], { exact: true })).text, 'saved');
  assert.deepEqual(calls, ['client', 'client', 'saved']);
});

socketTest('malformed records and reused PIDs do not hide a live workspace or dispatch a command twice', async ({ home, dir, open }) => {
  const calls: string[][] = [];
  await open(home, async argv => { calls.push(argv); return { text: 'saved', data: {} }; });
  const stale = { pid: process.pid, workspace: home, roots: [home], token: 'old' };
  const records = ['{', 'null', ...[{}, stale, { ...stale, pid: -1 }, { ...stale, pid: '123' }, { ...stale, pid: Number.MAX_SAFE_INTEGER },
    { ...stale, roots: [null] }, { ...stale, token: 2 }].map(entry => JSON.stringify(entry))];
  for (const [i, value] of records.entries()) await writeFile(join(dir, String(i).padStart(20, '0') + '.json'), value);
  assert.equal((await request(dir, home, ['create', 'Demo'])).text, 'saved');
  assert.deepEqual(calls, [['create', 'Demo']]);
});

socketTest('ef rejects an incorrect token before dispatch', async ({ home, dir, open }) => {
  let called = false;
  await open(home, async () => { called = true; return { text: '', data: {} }; });
  const record = join(dir, (await readdir(dir)).find(name => name.endsWith('.json'))!);
  const entry = JSON.parse(await readFile(record, 'utf8'));
  await writeFile(record, JSON.stringify({ ...entry, token: 'wrong' }));
  await assert.rejects(request(dir, home, ['restore']), /access denied/);
  assert.equal(called, false);
});

socketTest('ef reports a pending switch before the host exits and never sends two replies', async ({ home, dir, open }) => {
  const pending = { text: 'Reopening', data: { pending: true } };
  await open(home, async (_, beforeReopen) => {
    await beforeReopen(pending);
    return { text: 'Done', data: { pending: false } };
  });
  assert.deepEqual(await request(dir, home, ['undo']), pending);
});

socketTest('ef CLI prints only JSON on stdout for success and stderr for failure', async ({ home, open }) => {
  await open(await realpath(home), async argv => {
    if (argv[0] === 'undo') throw new Error('Nothing to undo');
    return { text: 'Current selection', data: { argv } };
  });
  const run = (...args: string[]) => promisify(execFile)(process.execPath, [require.resolve('../src/cli'), ...args], {
    cwd: home, env: { ...process.env, HOME: home, USERPROFILE: home }
  });
  const { stdout, stderr } = await run('activate', 'Editor Tools', '--json');
  assert.deepEqual(JSON.parse(stdout), { argv: ['activate', 'Editor Tools', '--json'] });
  assert.equal(stderr, '');
  const search = ['search', 'react', '--verified', '--min-rating', '4', '--json'];
  assert.deepEqual(JSON.parse((await run(...search)).stdout), { argv: search });
  assert.equal((await run('info', 'demo.tool')).stdout, 'Current selection\n');
  await assert.rejects(run('undo', '--json'), { code: 1, stdout: '', stderr: '{"error":"Nothing to undo"}\n' });
  assert.equal((await run('status')).stdout, 'Current selection\n');
});

socketTest('Fish completion reads only the targeted workspace and distinguishes folders, presets and IDs', async ({ home, dir, open }, t) => {
  const project = join(home, 'My Project');
  await mkdir(project);
  const calls: string[][] = [];
  await open(await realpath(project), async argv => {
    calls.push(argv);
    return { text: '', data: {
      folders: [{ name: 'Web & UI', extensions: ['demo.shared'] }, { name: 'React', extensions: ['demo.shared'] }],
      presets: [{ name: 'My preset' }], uncategorized: ['demo.loose']
    } };
  });
  const entry = require.resolve('../src/cli');
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const run = promisify(execFile);
  const ids = await run(process.execPath, [entry, '__complete', 'extensions', project], { env });
  assert.equal(ids.stdout, 'demo.shared\ndemo.loose\n');
  assert.deepEqual(calls, [['list', '--json']]);

  if (process.platform === 'win32') return t.skip('Fish completion requires a Unix shell.');
  if (spawnSync('fish', ['--version']).error) {
    if (process.env.CI) assert.fail('Install Fish to run the completion tests.');
    return t.skip('Fish is not installed.');
  }
  const bin = join(dir, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'ef'), '#!/usr/bin/env node\nrequire(' + JSON.stringify(entry) + ');\n', { mode: 0o700 });
  const completions = join(__dirname, '../../completions');
  async function tab(line: string) {
    // Let Fish discover ef.fish only when the launcher is available.
    const { stdout } = await run('fish', ['-N', '-c', 'set -g fish_complete_path $argv[1]; complete -C "$argv[2]"; true', completions, line],
      { cwd: home, env: { ...env, PATH: process.env.PATH + ':' + bin } });
    return stdout.split('\n').filter(Boolean).map(s => s.split('\t')[0]);
  }
  const commands = await tab('ef ');
  for (const command of ['activate', 'search', 'info']) assert.ok(commands.includes(command));
  const filters = await tab('ef --json search react --');
  for (const flag of ['--sort', '--min-rating', '--verified']) assert.ok(filters.includes(flag));
  assert.ok(!filters.includes('--dry-run'));
  assert.deepEqual(await tab('ef search rust --sort '), ['installs', 'rating', 'relevance', 'updated']);
  assert.ok(!(await tab('ef install --')).includes('--verified'));
  assert.deepEqual(await tab('ef --workspace "My Project" info '), ['demo.loose', 'demo.shared']);
  assert.ok((await tab('ef install --')).includes('--folder'));
  assert.ok(!(await tab('ef status --')).includes('--dry-run'));
  assert.deepEqual(await tab('ef --workspace "My Project" activate '), ['My preset', 'React', 'Web & UI']);
  assert.deepEqual(await tab('ef add demo.loose --workspace "My Project" --folder '), ['React', 'Web & UI']);
  assert.deepEqual(await tab('ef add '), []);
  assert.deepEqual(calls, Array(4).fill(['list', '--json']));
});
