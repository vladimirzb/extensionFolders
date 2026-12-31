import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCli } from '../src/cli/args';
import { marketplace } from '../src/cli/marketplace';

const publisher = { publisherName: 'demo', displayName: 'Demo', domain: 'https://example.com', isDomainVerified: true };
const assetUri = 'https://demo.gallerycdn.vsassets.io/extensions/demo/tool/1.0.0/123';
const tool = {
  publisher, extensionName: 'tool', displayName: 'Demo Tool', lastUpdated: '2026-01-02T00:00:00Z',
  versions: [{ version: '1.0.0', assetUri, properties: [] }],
  statistics: [
    { statisticName: 'install', value: 1500 }, { statisticName: 'downloadCount', value: 125 },
    { statisticName: 'averagerating', value: 4.5 }, { statisticName: 'ratingcount', value: 70 }
  ]
};
const gallery = (...extensions: object[]) => Response.json({ results: [{ extensions }] });

test('ef search filters ratings and verified domains without sending local data to the Marketplace', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => gallery(
    { ...tool, extensionName: 'other', publisher: { ...publisher, isDomainVerified: false, flags: 'verified' } },
    { ...tool, extensionName: 'low', statistics: [{ statisticName: 'averagerating', value: 4.49 }] },
    { ...tool, extensionName: 'unrated', statistics: [] }, tool
  ));
  const args = ['search', 'react', 'native', '--verified', '--min-rating', '4.5', '--sort', 'installs', '--workspace', '/private'];
  const { data, text } = await marketplace(parseCli(args), new Set(['private.tool', 'demo.tool']));
  const { results } = data as { results: Record<string, unknown>[] };
  assert.equal(results.length, 1);
  const { id, installs, downloads, rating, ratingCount, verified, installed } = results[0];
  assert.deepEqual([id, installs, downloads, rating, ratingCount, verified, installed], ['demo.tool', 1500, 125, 4.5, 70, true, true]);
  assert.match(text, /demo\.tool/);
  assert.equal(request.mock.callCount(), 1);
  const [url, options] = request.mock.calls[0].arguments;
  assert.doesNotMatch(JSON.stringify([url, options]), /private/);
  const { flags, filters: [filter] } = JSON.parse(String(options?.body));
  assert.equal(flags, 0x320);
  assert.ok(filter.criteria.some((c: { value: string }) => c.value === '37888'));
  assert.equal(filter.pageSize, 100);
  assert.equal(filter.sortBy, 4);
  assert.ok(filter.criteria.some((c: { value: string }) => c.value === 'react native'));
});

test('ef search ranks the page by stars and keeps full names in JSON only', async t => {
  const name = 'A very long name that would push the stars off the screen';
  const top = { ...tool, displayName: name, statistics: [{ statisticName: 'averagerating', value: 5 }] };
  t.mock.method(globalThis, 'fetch', async () => gallery(
    ...Array.from({ length: 10 }, (_, i) => ({ ...tool, extensionName: 'tool' + i })), top
  ));
  const { text, data } = await marketplace(parseCli(['search', 'demo', '--sort', 'rating']), new Set());
  const { results } = data as { results: Record<string, unknown>[] };
  assert.equal(results.length, 10);
  assert.equal(results[0].name, name);
  assert.match(text, /… ✓ +★ 5\.00/);
  assert.ok(!text.includes(name));
});

test('ef info matches an exact ID ignoring case and reads its manifest license', async t => {
  const request = t.mock.method(globalThis, 'fetch', async (_: unknown, options?: RequestInit) =>
    options?.method === 'POST' ? gallery({ ...tool, extensionName: 'toolkit' }, tool) : Response.json({ license: 'MIT' }));
  const { data, text } = await marketplace(parseCli(['info', 'Demo.Tool']), new Set());
  assert.match(text, /Installed\s+Not in local list/);
  assert.match(text, /Last updated\s+2026-01-02\n/);
  const { flags, filters: [filter] } = JSON.parse(String(request.mock.calls[0].arguments[1]?.body));
  assert.equal(flags, 0x101b0);
  assert.equal(filter.pageSize, 1);
  assert.ok(filter.criteria.some((c: { filterType: number; value: string }) => c.filterType === 7 && c.value === 'Demo.Tool'));
  const { id, version, license, installed } = data as Record<string, unknown>;
  assert.deepEqual([id, version, license, installed], ['demo.tool', '1.0.0', 'MIT', null]);
  assert.equal(String(request.mock.calls[1].arguments[0]), assetUri + '/Microsoft.VisualStudio.Code.Manifest');
  await assert.rejects(marketplace(parseCli(['info', 'demo.missing']), new Set()));
  assert.equal(request.mock.callCount(), 3);
});

test('ef info prefers the stable version and ignores untrusted manifest URLs', async t => {
  const versions = [
    { version: '2.0.0', assetUri, properties: [{ key: 'Microsoft.VisualStudio.Code.PreRelease', value: 'true' }] },
    { version: '1.0.0', assetUri: 'https://demo.gallerycdn.vsassets.io.example.com/extensions/demo/tool' }
  ];
  const request = t.mock.method(globalThis, 'fetch', async () => gallery({ ...tool, versions }));
  const { data, text } = await marketplace(parseCli(['info', 'demo.tool']), new Set(['demo.tool']));
  assert.match(text, /Installed\s+Yes/);
  assert.doesNotMatch(text, /pre-release/);
  assert.equal(Reflect.get(data, 'preRelease'), false);
  const { version, license } = data as Record<string, unknown>;
  assert.deepEqual([version, license], ['1.0.0', null]);
  assert.equal(request.mock.callCount(), 1);
});

test('ef info includes preview-only status in JSON and plain text', async t => {
  const versions = [{ version: '2.0.0', properties: [{ key: 'Microsoft.VisualStudio.Code.PreRelease', value: 'true' }] }];
  t.mock.method(globalThis, 'fetch', async () => gallery({ ...tool, versions }));
  const { text, data } = await marketplace(parseCli(['info', 'demo.tool', '--json']), new Set());
  assert.equal(JSON.parse(JSON.stringify(data)).preRelease, true);
  assert.match(text, /2\.0\.0 \(pre-release\)/);
});

test('ef info keeps missing statistics, workspace status and unavailable licenses unknown', async t => {
  t.mock.method(globalThis, 'fetch', async (_: unknown, options?: RequestInit) =>
    options?.method === 'POST' ? gallery({ ...tool, statistics: [] }) : new Response(null, { status: 404 }));
  const { data, text } = await marketplace(parseCli(['info', 'demo.tool']), new Set());
  assert.match(text, /Installed\s+Not in local list/);
  const { rating, downloads, installed, license } = data as Record<string, unknown>;
  assert.deepEqual([rating, downloads, installed, license], [null, null, null, null]);
});

test('ef search reports failed queries without echoing the response body', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('private error details', { status: 503 }));
  await assert.rejects(marketplace(parseCli(['search', 'react']), new Set()), error =>
    error instanceof Error && !error.message.includes('private error details'));
});
