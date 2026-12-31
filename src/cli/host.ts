import * as vscode from 'vscode';
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { cliHome, listen, type Handler, type Reply } from './connection';
import { profileInfo } from '../profiles/registry';
import { confirm, info, withSource } from '../sidebar/pickers';

const bin = path.join(cliHome, 'bin');
const setting = 'extensionFolders.cli.enabled';
const { commands, window, workspace } = vscode;

// The extension's install path changes on upgrade. Keep a stable launcher for external terminals.
async function installLauncher(context: vscode.ExtensionContext) {
  await fs.mkdir(bin, { mode: 0o700, recursive: true });
  async function write(file: string, content: string) {
    if (await fs.readFile(file, 'utf8').catch(() => undefined) === content) return;
    const temp = file + '.' + randomUUID();
    await fs.writeFile(temp, content, { flag: 'wx', mode: 0o700 });
    await fs.rename(temp, file);
  }
  const entry = context.asAbsolutePath('out/src/cli.js');
  await write(path.join(bin, 'ef'), '#!/usr/bin/env node\nrequire(' + JSON.stringify(entry) + ');\n');
  if (process.platform === 'win32') return write(path.join(bin, 'ef.cmd'), '@node "%~dp0ef" %*\r\n');

  // Link the managed copy so upgrades never replace a user's own completion file.
  const data = process.env.XDG_DATA_HOME;
  const vendor = path.join(data && path.isAbsolute(data) ? data : path.join(homedir(), '.local', 'share'), 'fish', 'vendor_completions.d');
  const script = path.join(cliHome, 'ef.fish');
  try {
    await write(script, await fs.readFile(context.asAbsolutePath('completions/ef.fish'), 'utf8'));
    await fs.mkdir(vendor, { recursive: true });
    await fs.symlink(script, path.join(vendor, 'ef.fish'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      void window.showWarningMessage(withSource('Could not set up Fish completions for ef. ' + String(error)));
    }
  }
}

export function registerCli(context: vscode.ExtensionContext, handle: Handler) {
  const env = context.environmentVariableCollection;
  const config = () => workspace.getConfiguration('extensionFolders.cli');
  const enabled = () => config().get('enabled') === true;
  const project = () => workspace.workspaceFile ?? workspace.workspaceFolders?.[0]?.uri;
  const supported = () => workspace.isTrusted && !vscode.env.remoteName && project()?.scheme === 'file';
  let running: vscode.Disposable | undefined;
  let generation = 0;
  let announce = false;
  function stop() {
    generation++;
    running?.dispose();
    running = undefined;
  }
  async function start(current: number) {
    const target = await fs.realpath(project()!.fsPath);
    const folders = workspace.workspaceFolders?.filter(f => f.uri.scheme === 'file') ?? [];
    const roots = await Promise.all(folders.map(f => fs.realpath(f.uri.fsPath).catch(() => f.uri.fsPath)));
    const server = await listen(cliHome, target, roots, async (argv, reply) => {
      const profile = (await profileInfo(context)).profiles.find(p => p.active)?.name;
      if (current !== generation || !supported() || !enabled()) throw new Error('CLI access disabled.');
      const identify = (reply: Reply) => ({
        ...reply,
        text: reply.text && [profile, target].filter(Boolean).join(' · ') + '\n' + reply.text,
        data: { workspace: target, profile, ...reply.data }
      });
      return identify(await handle(argv, result => reply(identify(result))));
    });
    try {
      await installLauncher(context);
      if (current !== generation) return server.dispose();
      running = server;
      // VS Code can start a terminal before this extension activates on reload.
      env.persistent = true;
      env.description = 'Makes the ef command available in this terminal.';
      env.append('PATH', path.delimiter + bin);
      if (announce) {
        announce = false;
        info('Run Terminal: Create New Terminal in VS Code, then try ef list. For external terminals, add ' + bin + ' to PATH. Requires Node.js.');
      }
    } catch (error) {
      server.dispose();
      throw error;
    }
  }
  function refresh() {
    stop();
    if (!supported() || !enabled()) return env.delete('PATH');
    const current = generation;
    void start(current).catch(error => {
      if (current !== generation) return;
      env.delete('PATH');
      void window.showErrorMessage(withSource('CLI · ' + error.message));
    });
  }
  context.subscriptions.push(
    { dispose: stop },
    commands.registerCommand('extensionFolders.enableCli', async () => {
      if (!supported()) return window.showWarningMessage(withSource('Open a trusted local folder or saved workspace to use ef.'));
      const detail = [
        'Programs running as you can read your extensions, edit folders and change selections in trusted local windows. Installs and reopens ask first.',
        'ef search and ef info send queries or extension IDs to Microsoft, including when run by agents.',
        'The ef launcher will be added to ' + bin + '.' +
          (process.platform === 'win32' ? '' : ' Fish completions will be installed for your user account.')
      ].join('\n\n');
      if (!await confirm('Enable the ef CLI?', detail, 'Enable')) return;
      announce = true;
      await config().update('enabled', true, vscode.ConfigurationTarget.Global);
    }),
    commands.registerCommand('extensionFolders.disableCli', () => config().update('enabled', false, vscode.ConfigurationTarget.Global)),
    workspace.onDidChangeConfiguration(event => { if (event.affectsConfiguration(setting)) refresh(); }),
    workspace.onDidGrantWorkspaceTrust(refresh),
    workspace.onDidChangeWorkspaceFolders(refresh)
  );
  refresh();
}
