import type { ExtensionContext } from 'vscode';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { confirm, info } from '../sidebar/pickers';

type Stamp = { pid: number; revision: number };
type LocalProfile = { key: string; legacy: boolean };
const maxPid = 0x7fffffff;
const revisionKey = 'libraryRevision';
const revision = (context: ExtensionContext) => context.globalState.get<number>(revisionKey) ?? 0;
const profile = (context: ExtensionContext) => context.globalState.get<LocalProfile>('localProfile');
export const profileKey = (context: ExtensionContext) => profile(context)!.key;
const stampPath = (context: ExtensionContext) =>
  join(context.globalStorageUri.fsPath, 'library-' + encodeURIComponent(profile(context)?.key ?? 'initializing'));
export const conflict = 'Your folders changed in another window. Review the updated list and try again.';
const retryIntervalMs = 25;
const attempts = 40;

async function readStamp(path: string) {
  try {
    const stamp = JSON.parse(await fs.readFile(path, 'utf8')) as Stamp;
    if (!Number.isInteger(stamp?.pid) || stamp.pid <= 0 || stamp.pid > maxPid || !Number.isSafeInteger(stamp.revision)) {
      throw new SyntaxError('Invalid folder save marker.');
    }
    return stamp;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function exited(pid: number) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

// Remove only our token. A concurrent cleanup may already have let another host in.
async function release(lock: string, token: string) {
  await fs.rm(join(lock, token), { force: true });
  await fs.rmdir(lock).catch(error => {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
  });
}

async function cleanLock(lock: string) {
  const stat = await fs.lstat(lock);
  if (stat.isDirectory()) {
    const [token] = await fs.readdir(lock);
    if (!token) await fs.rmdir(lock);
    else if (/^\d+-[\da-f-]+$/.test(token) && exited(parseInt(token, 10))) await release(lock, token);
    return;
  }
  // Older versions created the file before writing its owner. Give an unfinished write time to finish.
  const graceMs = 5000;
  try {
    const owner = await readStamp(lock);
    if (owner && exited(owner.pid)) await fs.unlink(lock);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    if (Date.now() - stat.mtimeMs > graceMs) await fs.unlink(lock);
  }
}

async function claim(lock: string, token: string) {
  // Atomically publish a nonempty directory so a crash cannot leave an ownerless lock.
  const staged = lock + '-' + token;
  await fs.mkdir(staged, { recursive: true });
  try {
    await fs.writeFile(join(staged, token), '');
    await fs.rename(staged, lock);
    return true;
  } catch (error) {
    await fs.rm(staged, { recursive: true, force: true });
    if (!['EEXIST', 'ENOTEMPTY', 'ENOTDIR', 'EPERM'].includes((error as NodeJS.ErrnoException).code!)) throw error;
    await cleanLock(lock).catch(cause => {
      if (!['ENOENT', 'EISDIR', 'ENOTDIR', 'ENOTEMPTY', 'EEXIST'].includes(cause.code)) throw cause;
    });
    return false;
  }
}

async function acquire(lock: string, layout = false) {
  const token = process.pid + '-' + randomUUID();
  for (let attempt = 0; attempt < attempts; ++attempt) {
    if (await claim(lock, token)) return token;
    if (layout) break;
    await delay(retryIntervalMs);
  }
  throw new Error('Another window was saving folders. Review the list and try again.');
}

type Changes = () => Record<string, unknown> | undefined;
type SaveOptions = { layout?: boolean; recover?: Stamp };
const pending = new WeakMap<ExtensionContext, Promise<void>>();

// An install event and its CLI assignment can both save in the same host.
export function updateProfile(context: ExtensionContext, changes: Changes, options: SaveOptions = {}) {
  const ready = pending.get(context) ?? Promise.resolve();
  const save = ready.then(() => writeProfile(context, changes, options));
  pending.set(context, save.catch(() => {}));
  return save;
}

// VS Code flushes this extension's entire cached globalState, even when only a pin or sort order changes.
async function writeProfile(context: ExtensionContext, changes: Changes, options: SaveOptions) {
  const stamp = stampPath(context);
  const lock = stamp + '.lock';
  const token = await acquire(lock, options.layout);
  try {
    const last = await readStamp(stamp);
    const saved = last?.revision ?? 0;
    if (options.recover) {
      if (!isDeepStrictEqual(last, options.recover)) throw new Error(conflict);
    } else {
      for (let i = 0; saved > revision(context) && i < attempts && !options.layout; ++i) await delay(retryIntervalMs);
      if (saved > revision(context)) throw new Error(conflict + ' If this persists, run Extension Folders: Recover Folder Saves.');
    }
    const current = revision(context);
    const next = Math.max(saved, current) + 1;
    await fs.writeFile(join(lock, token), JSON.stringify({ pid: process.pid, revision: next }));
    const patch = changes();
    if (!patch) return;
    if (stamp !== stampPath(context) || current !== revision(context)) throw new Error(conflict);
    if (!patch.localProfile && !profile(context)) throw new Error(conflict);
    const updates = Object.entries({ ...patch, [revisionKey]: next });
    await Promise.all(updates.map(([key, value]) => context.globalState.update(key, value)));
    await fs.rename(join(lock, token), patch.localProfile ? stampPath(context) : stamp);
  } finally {
    await release(lock, token);
  }
}

export async function localProfile(context: ExtensionContext) {
  if (!profile(context)) {
    await updateProfile(context, () => {
      if (profile(context)) return;
      const legacy = !!(context.globalState.get('library') || context.globalState.get('seenExtensions'));
      return { localProfile: { key: randomUUID(), legacy } };
    });
  }
  return profile(context)!;
}

export async function recoverSaves(context: ExtensionContext) {
  const last = await readStamp(stampPath(context));
  const current = revision(context);
  if (!last || last.revision <= current) return info('Folder saves are up to date.');
  if (last.pid !== process.pid && !exited(last.pid)) return info('Close the other VS Code windows for this profile and try again.');
  const layout = context.globalState.get('library');
  const detail = 'Close other windows using this profile and export your folders first. This keeps the current layout. Missing folders can only be restored from a backup.';
  if (!await confirm('Recover folder saves using the current layout?', detail, 'Keep Current Layout')) return;
  await updateProfile(context, () => {
    if (current !== revision(context) || !isDeepStrictEqual(layout, context.globalState.get('library'))) throw new Error(conflict);
    return {};
  }, { recover: last });
  info('Folder saves recovered. The current layout was kept.');
}
