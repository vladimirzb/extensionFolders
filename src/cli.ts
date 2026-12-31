#!/usr/bin/env node
import { realpath } from 'node:fs/promises';
import { help, parseCli } from './cli/args';
import { cliHome, request, type Reply } from './cli/connection';
import type { Library } from './folders/library';

const argv = process.argv.slice(2);
const inventoryTimeoutMs = 750;
const defaultColumns = 80;

async function inventory(workspace?: string) {
  const target = await realpath(workspace ?? process.cwd());
  const { data } = await request(cliHome, target, ['list'], { exact: workspace !== undefined, timeout: inventoryTimeoutMs });
  const { folders, presets, uncategorized } = data as Pick<Library, 'folders' | 'presets'> & {
    uncategorized: string[]
  };
  const ids = new Set([...folders.flatMap(folder => folder.extensions), ...uncategorized]);
  return { folders, presets, ids };
}

// Tab can only request the current inventory, never execute the command being typed.
async function complete(kind: string, workspace?: string) {
  const { folders, presets, ids } = await inventory(workspace);
  if (kind === 'extensions') {
    for (const id of ids) console.log(id);
  } else if (kind === 'folders' || kind === 'selections') {
    for (const folder of folders) console.log(folder.name + '\tFolder');
    if (kind === 'selections') for (const preset of presets) console.log(preset.name + '\tPreset');
  }
}

async function main() {
  if (argv[0] === '__complete') return complete(argv[1], argv[2]);
  const options = parseCli(argv);
  const { command, workspace, json } = options;
  let reply: Reply;
  if (command === 'help') {
    reply = { text: help, data: { help } };
  } else {
    reply = await request(cliHome, await realpath(workspace ?? process.cwd()), argv, { exact: workspace !== undefined });
  }
  if (json) return console.log(JSON.stringify(reply.data));
  if (!process.stdout.isTTY || process.env.TERM === 'dumb' || process.env.INK_SCREEN_READER === 'true') {
    return console.log(reply.text);
  }
  const { format } = await import('../terminal/index.mjs');
  console.log(format(reply, process.stdout.columns || defaultColumns));
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(argv.includes('--json') ? JSON.stringify({ error: message }) : 'ef: ' + message);
  process.exitCode = 1;
});
