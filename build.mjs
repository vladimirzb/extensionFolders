import { build } from 'esbuild';

await build({
  entryPoints: ['webview/Sidebar.tsx'], outfile: 'out/webview/sidebar.bundle.js',
  bundle: true, minify: true, target: 'es2022', sourcemap: true
});

// Ink uses top-level await. Keep its ESM bundle separate from the extension host.
await build({
  entryPoints: ['terminal/index.mts'], outfile: 'out/terminal/index.mjs',
  platform: 'node', target: 'node22', format: 'esm', bundle: true, minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  external: ['*/devtools.js'],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" }
});
