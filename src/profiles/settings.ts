import * as vscode from 'vscode';
import { updateProfile } from './state';
import { withSource } from '../sidebar/pickers';

type Value = string | number | boolean;
export type Setting = {
  key: string; label: string; value?: Value; pinned: boolean; overridden?: boolean;
};
export type SettingsUpdate = { type: 'settings'; settings: Setting[] };
export type SettingsAction =
  | { action: 'json' | 'pick' }
  | { action: 'open'; key: string }
  | { action: 'pin'; key: string; pinned: boolean };

const starter = ['editor.fontSize', 'editor.tabSize', 'editor.formatOnSave'];
const pinKey = 'pinnedSettings';
// Only preview these values. Other pins can point to private paths or credentials.
const previews = new Map([
  ['workbench.colorTheme', 'Color theme'],
  ['editor.fontSize', 'Font size'],
  ['editor.tabSize', 'Tab size'],
  ['editor.lineNumbers', 'Line numbers'],
  ['editor.formatOnSave', 'Format on save'],
  ['files.autoSave', 'Auto save'],
  ['prettier.singleQuote', 'Prettier single quotes'],
  ['prettier.semi', 'Prettier semicolons'],
  ['python.analysis.typeCheckingMode', 'Python type checking']
]);

async function chooseSetting(pins: string[]) {
  const keys = new Set<string>();
  const sections = vscode.extensions.all.flatMap(ext => ext.packageJSON?.contributes?.configuration ?? []);
  for (const section of sections) {
    for (const key of Object.keys(section?.properties ?? {})) {
      if (/^[\w.-]+$/.test(key) && !pins.includes(key) && !previews.has(key)) keys.add(key);
    }
  }
  const choice = await vscode.window.showQuickPick([...keys].sort(), {
    title: withSource('Pin an extension setting'), placeHolder: 'Choose a shortcut to open in VS Code Settings'
  });
  if (choice && keys.has(choice)) return choice;
}

export function profileSettings(context: vscode.ExtensionContext) {
  const pins = () => context.globalState.get<string[]>(pinKey) ?? starter;

  function read(): SettingsUpdate {
    const config = vscode.workspace.getConfiguration();
    const pinned = pins();
    const settings: Setting[] = [];
    for (const [key, label] of previews) {
      const info = config.inspect<Value>(key);
      // Show the user value even when this workspace overrides it.
      const value = info?.globalValue ?? info?.defaultValue;
      if (!info || !['boolean', 'number', 'string'].includes(typeof value)) continue;
      settings.push({ key, label, value, pinned: pinned.includes(key), overridden: info.workspaceValue !== undefined });
    }
    for (const key of pinned) {
      if (!previews.has(key) && config.inspect(key)) settings.push({ key, label: key, pinned: true });
    }
    return { type: 'settings', settings };
  }

  async function handle(message: SettingsAction) {
    if (message.action === 'json') return vscode.commands.executeCommand('workbench.action.openSettingsJson');
    if (message.action === 'pick') {
      const key = await chooseSetting(pins());
      if (key && !pins().includes(key) && vscode.workspace.getConfiguration().inspect(key)) {
        await updateProfile(context, () => ({ [pinKey]: [...new Set([...pins(), key])] }));
      }
      return;
    }
    if (message.action !== 'open' && message.action !== 'pin') return;
    const { key } = message;
    const setting = read().settings.find(item => item.key === key);
    if (!setting) return;
    if (message.action === 'open') return vscode.commands.executeCommand('workbench.action.openSettings', '@id:' + key);
    if (typeof message.pinned !== 'boolean' || message.pinned === setting.pinned) return;
    return updateProfile(context, () => ({ [pinKey]: message.pinned ? [...new Set([...pins(), key])] : pins().filter(id => id !== key) }));
  }

  return { read, handle };
}
