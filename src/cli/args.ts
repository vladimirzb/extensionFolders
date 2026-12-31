import { parseArgs } from 'node:util';
import { validExtensionId } from '../folders/library';

export const maxRating = 5;
export const pageSize = 100;
export const resultLimit = 10;

export const help = `Usage: ef <command> [options]

  list                              List folders, extensions and presets
  status                            Show the current selection and paused extensions
  search <terms...>                 Search the VS Code Marketplace
  info <publisher.name>             Show Marketplace details and installed status
  create <name> [--parent <folder>] Create a folder or subfolder
  add <id...> --folder <folder>     Add installed extensions to a folder
  install <id...> [--folder <name>] Ask VS Code to install missing extensions
  activate <name...>                Replace checks with folders or presets
  enable <name...>                  Add folders or presets to the current checks
  restore                           Check all folders and restore paused extensions
  undo                              Undo the last switch

  --workspace <path>  Target an open workspace (default: current directory)
  --dry-run           Preview a change without applying it
  --json              Print machine-readable output
  -h, --help          Show this help

Search options
  --sort <order>      relevance (default), installs, rating or updated
  --min-rating <n>    Minimum star rating from 0 to ${maxRating}
  --verified          Only publishers with a verified domain

Search shows up to ${resultLimit} matches from the first ${pageSize} Marketplace results.
Search and info send queries to Microsoft through VS Code, including with --json.
Open a trusted local workspace and run “Extension Folders: Enable CLI (ef)”.
Checking a folder includes its subfolders. Switching may reopen the workspace.

  ef list --json
  ef search react --sort installs --min-rating 4 --verified
  ef info ms-python.python
  ef install dbaeumer.vscode-eslint --folder React
  ef activate React "Editor Tools" --dry-run`;

const commands = [
  'help', 'list', 'status', 'search', 'info', 'create', 'add', 'install', 'activate', 'enable', 'restore', 'undo'
] as const;
const sorts = ['relevance', 'installs', 'rating', 'updated'] as const;
const text = { type: 'string', multiple: true } as const;

function readArgs(argv: string[]) {
  if (!Array.isArray(argv) || !argv.every(arg => typeof arg === 'string')) throw new Error('Expected string arguments.');
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' }, json: { type: 'boolean' }, 'dry-run': { type: 'boolean' },
      workspace: text, folder: text, parent: text, sort: text, 'min-rating': text,
      verified: { type: 'boolean', multiple: true }
    }
  });
  const [name = 'help', ...args] = values.help ? [] : positionals;
  const command = commands.find(c => c === name);
  if (!command) throw new Error('Unknown command. Run ef --help for usage.');
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value) && value.length > 1) throw new Error(`Specify --${key} only once.`);
  }
  const workspace = values.workspace?.[0], folder = values.folder?.[0], parent = values.parent?.[0];
  const dryRun = !!values['dry-run'];
  if ([...args, workspace, folder, parent].some(value => value?.trim() === '')) throw new Error('Arguments cannot be blank.');
  return { command, args, workspace, folder, parent, dryRun, json: !!values.json,
    sort: values.sort?.[0], rating: values['min-rating']?.[0], verified: !!values.verified };
}

type Args = ReturnType<typeof readArgs>;

function validateOptions({ command, folder, parent, dryRun }: Args) {
  if (folder && command !== 'add' && command !== 'install') throw new Error('--folder requires add or install.');
  if (parent && command !== 'create') throw new Error('--parent requires create.');
  if (command === 'add' && !folder) throw new Error('Specify a destination with --folder.');
  if (dryRun && ['help', 'list', 'status', 'info', 'search'].includes(command)) throw new Error('--dry-run requires a change.');
}

function validateArguments({ command, args }: Args) {
  if (command === 'info') {
    if (args.length !== 1 || !validExtensionId(args[0])) throw new Error('Specify one extension ID in publisher.name format.');
  } else if (command === 'create') {
    if (args.length !== 1) throw new Error('Specify one name for the new folder.');
  } else if (['activate', 'enable', 'add', 'install'].includes(command)) {
    if (!args.length) throw new Error(`Missing arguments for ef ${command}. Run ef --help for usage.`);
  } else if (args.length) {
    throw new Error(`Unexpected arguments for ef ${command}. Run ef --help for usage.`);
  }
}

export function parseCli(argv: string[]) {
  const parsed = readArgs(argv);
  validateOptions(parsed);
  const { command, sort: order, rating, verified, ...options } = parsed;
  if (command === 'search') {
    if (!options.args.length) throw new Error('Specify search terms. Try ef search react.');
    const sort = sorts.find(value => value === (order ?? 'relevance'));
    if (!sort) throw new Error('Valid --sort values are ' + sorts.join(', ') + '.');
    if (rating !== undefined && (!/^(?:\d+|\d*\.\d+)$/.test(rating) || Number(rating) > maxRating)) {
      throw new Error(`--min-rating must be a number from 0 to ${maxRating}.`);
    }
    return { command, ...options, sort, minRating: rating === undefined ? undefined : Number(rating), verified };
  }
  if (order !== undefined || rating !== undefined || verified) throw new Error('--sort, --min-rating and --verified require search.');
  validateArguments(parsed);
  return { command, ...options };
}
