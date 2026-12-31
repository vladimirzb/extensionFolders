import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { homedir } from 'node:os';
import * as path from 'node:path';

export const cliHome = path.join(homedir(), '.extension-folders');
const setup = 'Open a trusted local workspace in VS Code and run “Extension Folders: Enable CLI (ef)”.';
const groupAndOtherPermissions = 0o077;
const endpointIdBytes = 10;
const socketPathLimitBytes = 103;
const requestTimeoutMs = 5_000;
const maxPid = 0x7fffffff;
const maxRequestChars = 32_768;
const maxReplyChars = 8_388_608;
export type Reply = { text: string; data: object };
export type Handler = (argv: string[], beforeReopen: (reply: Reply) => Promise<void>) => Promise<Reply>;
type Endpoint = { workspace: string; roots: string[]; pid: number; token: string };
const pipe = (dir: string, id: string) => process.platform === 'win32'
  ? '\\\\.\\pipe\\extension-folders-' + id : path.join(dir, id + '.sock');

async function checkDirectory(dir: string) {
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || stat.mode & groupAndOtherPermissions))) {
    throw new Error('The CLI needs a private directory owned by you (mode 700): ' + dir);
  }
}

// One JSON line per direction. Named pipes need the connection open for the reply.
async function receive(socket: Socket, limit: number) {
  let data = '';
  socket.setEncoding('utf8');
  for await (const chunk of socket.iterator({ destroyOnReturn: false })) {
    data += chunk;
    if (data.length > limit) {
      socket.destroy();
      throw new Error('CLI message too large.');
    }
    if (data.endsWith('\n')) return JSON.parse(data);
  }
  throw new Error('VS Code disconnected. Check ef status before retrying.');
}

export async function listen(dir: string, workspace: string, roots: string[], handle: Handler) {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await checkDirectory(dir);
  const id = randomBytes(endpointIdBytes).toString('hex');
  const address = pipe(dir, id);
  if (process.platform !== 'win32' && Buffer.byteLength(address) > socketPathLimitBytes) throw new Error('CLI socket path too long: ' + address);
  const file = path.join(dir, id + '.json');
  const token = randomUUID();
  let active = true;
  async function serve(socket: Socket) {
    socket.on('error', () => socket.destroy());
    socket.setTimeout(requestTimeoutMs, () => socket.destroy());
    const send = (result: Reply | { error: string }) => new Promise<void>(resolve => {
      if (!socket.writable) return resolve();
      socket.end(JSON.stringify(result) + '\n', resolve);
    });
    try {
      const request = await receive(socket, maxRequestChars);
      socket.setTimeout(0);
      if (!active || request?.token !== token) throw new Error('CLI access denied.');
      await send(await handle(request.argv, send));
    } catch (error) {
      await send({ error: error instanceof Error ? error.message : String(error) });
    }
  }
  const server = createServer(socket => {
    serve(socket).catch(() => socket.destroy());
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(address, resolve));
  try {
    const entry: Endpoint = { workspace, roots, pid: process.pid, token };
    await fs.writeFile(file + '.tmp', JSON.stringify(entry), { mode: 0o600, flag: 'wx' });
    await fs.rename(file + '.tmp', file);
  } catch (error) {
    server.close();
    throw error;
  }
  return { dispose() {
    active = false;
    server.close();
    void fs.unlink(file).catch(() => {});
  } };
}

// Prefer the most specific workspace. Siblings with a shared prefix are unrelated.
function matchWorkspace(target: string, { workspace, roots }: Endpoint, exact: boolean) {
  // A standalone folder and the same root in a saved workspace must tie.
  if (!path.relative(workspace, target)) return workspace.length;
  if (exact) return 0;
  let score = 0;
  for (const root of roots) {
    const child = path.relative(root, target);
    if (!path.isAbsolute(child) && child !== '..' && !child.startsWith('..' + path.sep)) score = Math.max(score, root.length);
  }
  return score;
}

async function readEndpoint(record: string) {
  const absolute = (value: unknown) => typeof value === 'string' && path.isAbsolute(value);
  try {
    const entry: Endpoint = JSON.parse(await fs.readFile(record, 'utf8'));
    if (!Number.isInteger(entry?.pid) || entry.pid <= 0 || entry.pid > maxPid) return;
    if (typeof entry.token !== 'string' || !entry.token || !absolute(entry.workspace) || !Array.isArray(entry.roots) || !entry.roots.every(absolute)) return;
    process.kill(entry.pid, 0);
    return entry;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ESRCH') await fs.unlink(record).catch(() => {});
    else if (!(error instanceof SyntaxError) && !['ENOENT', 'EPERM', 'EACCES'].includes(code ?? '')) throw error;
  }
}

// A crashed host's PID may now belong to another process. Connect before resolving a tie, without sending a command.
async function connect(address: string) {
  const socket = createConnection(address);
  socket.on('error', () => socket.destroy());
  const timedOut = () => socket.destroy(new Error('Timed out connecting to VS Code.'));
  socket.setTimeout(requestTimeoutMs, timedOut);
  try {
    await once(socket, 'connect');
    socket.off('timeout', timedOut);
    return socket;
  } catch (error) {
    socket.destroy();
    const { code } = error as NodeJS.ErrnoException;
    if (code !== 'ENOENT' && code !== 'ECONNREFUSED') throw error;
  }
}

async function matchingWindows(dir: string, target: string, exact: boolean) {
  try {
    await checkDirectory(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(setup, { cause: error });
    throw error;
  }
  const matches = [];
  for (const file of await fs.readdir(dir, { withFileTypes: true })) {
    if (!file.isFile() || !/^[a-f0-9]{20}\.json$/.test(file.name)) continue;
    const entry = await readEndpoint(path.join(dir, file.name));
    if (!entry) continue;
    const score = matchWorkspace(target, entry, exact);
    if (score) matches.push({ score, address: pipe(dir, path.basename(file.name, '.json')), token: entry.token });
  }
  return matches.sort((a, b) => b.score - a.score);
}

async function findEndpoint(dir: string, target: string, exact: boolean) {
  const matches = await matchingWindows(dir, target, exact);
  let active: { score: number; socket: Socket; token: string } | undefined;
  try {
    for (const { score, address, token } of matches) {
      if (active && score < active.score) break;
      const socket = await connect(address);
      if (!socket) continue;
      if (active) {
        socket.destroy();
        throw new Error('Several windows match. Use --workspace with a saved workspace file or close the extra window.');
      }
      active = { score, socket, token };
    }
    if (!active) throw new Error(`No open workspace matched ${target}. ${setup} Try --workspace <path>.`);
    return active;
  } catch (error) {
    active?.socket.destroy();
    throw error;
  }
}

export async function request(dir: string, target: string, argv: string[],
  { exact = false, timeout = 180_000 }: { exact?: boolean; timeout?: number } = {}): Promise<Reply> {
  const { socket, token } = await findEndpoint(dir, target, exact);
  socket.setTimeout(timeout, () => socket.destroy(new Error('VS Code took too long. Check ef status before retrying.')));
  socket.write(JSON.stringify({ token, argv }) + '\n');
  try {
    const result = await receive(socket, maxReplyChars);
    if (result.error) throw new Error(result.error);
    return result;
  } finally {
    socket.destroy();
  }
}
