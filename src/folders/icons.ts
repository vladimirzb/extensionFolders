import { iconSize } from '../sidebar/messages';

// The same names and aliases drive the picker, folder icons and tag grouping.
export const icons = new Map([
  ['.NET', 'dotnet', 'dotnet', '.net core'],
  ['AI', 'agent', 'openai', 'chatgpt', 'codex', 'copilot'],
  ['Android', 'android'],
  ['Angular', 'angular', 'angularjs'],
  ['C', 'c'],
  ['C / C++', 'cpp', 'c/c++', 'cpptools'],
  ['C++', 'cpp', 'cpp'],
  ['C#', 'csharp', 'csharp'],
  ['Clang', 'clangd', 'clangd'],
  ['CMake', 'cmake'],
  ['Color Themes', 'palette', 'color-theme', 'color theme'],
  ['Comments', 'folder-messages', 'better-comments'],
  ['CSS', 'css'],
  ['CSV', 'table', 'tsv'],
  ['Cypress', 'cypress'],
  ['Dart', 'dart'],
  ['Deno', 'deno'],
  ['Docker', 'docker', 'docker-compose'],
  ['ESLint', 'eslint'],
  ['F#', 'fsharp', 'fsharp'],
  ['Flutter', 'folder-flutter'],
  ['Git', 'git'],
  ['GitHub Actions', 'github-actions-workflow', 'github-actions'],
  ['Go', 'go', 'golang'],
  ['Gradle', 'gradle'],
  ['GraphQL', 'graphql', 'gql'],
  ['HTML', 'html', 'html5'],
  ['Icon Themes', 'folder-ui', 'icon-theme', 'icon theme', 'file-icon-theme'],
  ['Java', 'java'],
  ['JavaScript', 'javascript', 'js', 'jsx'],
  ['Jest', 'jest'],
  ['JSON', 'json', 'jsonc'],
  ['Jupyter', 'jupyter', 'notebooks', 'ipynb'],
  ['Kotlin', 'kotlin'],
  ['Kubernetes', 'kubernetes', 'k8s'],
  ['LaTeX', 'tex', 'tex'],
  ['Linux', 'folder-linux'],
  ['Lua', 'lua'],
  ['Markdown', 'markdown', 'md'],
  ['Maven', 'maven'],
  ['MongoDB', 'folder-cluster', 'mongo'],
  ['NestJS', 'nest', 'nest.js'],
  ['Next.js', 'next', 'nextjs', 'next-js'],
  ['Nix', 'nix', 'nixos'],
  ['Node.js', 'nodejs', 'nodejs', 'node-js'],
  ['PHP', 'php'],
  ['Playwright', 'playwright'],
  ['PostgreSQL', 'folder-database', 'postgres'],
  ['Prettier', 'prettier'],
  ['Product Icons', 'folder-symbols', 'product-icon-theme', 'product icon theme'],
  ['Python', 'python', 'python3', 'py'],
  ['React', 'react', 'reactjs', 'react.js', 'react js'],
  ['Redis', 'folder-redis.clone'],
  ['Ruby', 'ruby'],
  ['Rust', 'rust'],
  ['Sass', 'sass', 'scss'],
  ['SQL', 'database', 'database', 'sqlite', 'mysql'],
  ['Svelte', 'svelte'],
  ['Swift', 'swift'],
  ['Tailwind CSS', 'tailwindcss', 'tailwind', 'tailwindcss'],
  ['Terminal', 'console', 'shell', 'bash'],
  ['Terraform', 'terraform'],
  ['Testing', 'folder-test', 'tests'],
  ['Themes', 'palette', 'theme'],
  ['TypeScript', 'typescript', 'ts', 'tsx'],
  ['Vitest', 'vitest'],
  ['Vue', 'vue', 'vuejs', 'vue.js'],
  ['YAML', 'yaml', 'yml']
].map(([name, file, ...aliases]) => [name, { file, aliases }]));

const names = new Map([...icons].flatMap(([name, { aliases }]) =>
  [name, ...aliases].map(alias => [alias.toLowerCase(), name] as const)));

export function iconName(text: string) {
  return names.get(text.toLowerCase());
}

export function namedIcon(text: string) {
  return iconName(text) ?? text.split(/[\s_/-]+/).map(iconName).find(Boolean);
}

const maxIconLength = 16_384;
const pngWidthOffset = 16;
const pngHeightOffset = 20;
const pngEndBytes = 12;
const pngOverhead = 45; // Signature, IHDR and IEND, without any image data.

export function validIcon(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > maxIconLength) return false;
  if (icons.has(value)) return true;
  // Only accept the 48px PNG thumbnails produced by the picker, never paths or external URLs.
  if (!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const png = Buffer.from(value.slice('data:image/png;base64,'.length), 'base64');
  return png.length > pngOverhead && png.subarray(0, pngWidthOffset).toString('hex') === '89504e470d0a1a0a0000000d49484452'
    && png.readUInt32BE(pngWidthOffset) === iconSize && png.readUInt32BE(pngHeightOffset) === iconSize
    && png.subarray(-pngEndBytes).toString('hex') === '0000000049454e44ae426082';
}
