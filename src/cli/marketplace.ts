import { validExtensionId, type Inventory } from '../folders/library';
import { maxRating, pageSize, resultLimit, type parseCli } from './args';

const endpoint = 'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery';
const sortBy = { relevance: 0, installs: 4, rating: 6, updated: 1 };
const filterType = { target: 8, searchText: 10, extensionName: 7, excludeWithFlags: 12 };
const include = { validatedOnly: 0x20, statistics: 0x100, latestOnly: 0x200,
  stableAndPreview: 0x10000, versionProperties: 0x10, assetUri: 0x80 };
const galleryTimeoutMs = 12_000;
const manifestTimeoutMs = 4_000;
export const noMatches = `No matches in the first ${pageSize} Marketplace results.`;
type LocalExtensions = Pick<Inventory, 'has'>;
type Search = Extract<ReturnType<typeof parseCli>, { command: 'search' }>;
type Listing = {
  publisher: { publisherName: string; displayName?: string; isDomainVerified?: boolean };
  extensionName: string;
  displayName?: string;
  lastUpdated?: string;
  statistics?: { statisticName: string; value: number }[];
  versions?: { version: string; assetUri?: string; properties?: { key: string; value: string }[] }[];
};

async function queryGallery(term: string, sort?: Search['sort']): Promise<Listing[]> {
  const criteria = [
    { filterType: filterType.target, value: 'Microsoft.VisualStudio.Code' },
    { filterType: sort ? filterType.searchText : filterType.extensionName, value: term },
    { filterType: filterType.excludeWithFlags, value: '37888' } // Same as vsce. Exclude unpublished, locked and hidden listings.
  ];
  const filter = { criteria, pageNumber: 1, pageSize: sort ? pageSize : 1, sortBy: sort ? sortBy[sort] : 0,
    sortOrder: sort && sort !== 'relevance' ? 2 : 0 };
  const flags = include.validatedOnly | include.statistics |
    (sort ? include.latestOnly : include.stableAndPreview | include.versionProperties | include.assetUri);
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(galleryTimeoutMs),
    headers: { 'User-Agent': 'Extension-Folders', 'Content-Type': 'application/json', Accept: 'application/json;api-version=7.2-preview.1' },
    body: JSON.stringify({ filters: [filter], assetTypes: [], flags })
  }).catch(error => {
    throw new Error(error.name === 'TimeoutError' ? 'Marketplace request timed out.' : 'Could not reach the VS Code Marketplace.');
  });
  if (!response.ok) throw new Error(`Marketplace request failed (HTTP ${response.status}).`);
  const data = await response.json().catch(() => undefined);
  const items = data?.results?.[0]?.extensions;
  if (!Array.isArray(items)) throw new Error('Invalid Marketplace response.');
  return items;
}

// Publisher-supplied text must stay on one line and cannot contain terminal escape sequences.
export function label(value: unknown) {
  return typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim() : '';
}

function summarize(item: Listing, installed: LocalExtensions) {
  const publisher = item?.publisher;
  const id = publisher?.publisherName && item.extensionName && publisher.publisherName + '.' + item.extensionName;
  if (!validExtensionId(id)) throw new Error('Invalid Marketplace extension ID.');
  function stat(name: string) {
    const value = Array.isArray(item.statistics) && item.statistics.find(s => s?.statisticName === name)?.value;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  }
  const rating = stat('averagerating');
  const updated = Date.parse(item.lastUpdated ?? '');
  return {
    id, name: label(item.displayName) || id, publisher: label(publisher.displayName) || publisher.publisherName,
    verified: publisher.isDomainVerified === true, installs: stat('install'), downloads: stat('downloadCount'),
    rating: rating && rating <= maxRating ? rating : null, ratingCount: stat('ratingcount'),
    lastUpdated: Number.isFinite(updated) ? new Date(updated).toISOString() : null,
    // VS Code may omit disabled tools from the local inventory.
    installed: installed.has(id.toLowerCase()) ? true : null,
    url: 'https://marketplace.visualstudio.com/items?itemName=' + id
  };
}

async function manifestLicense(assetUri: string | undefined, publisher: string) {
  // Never follow an arbitrary URL or redirect from a listing.
  const prefix = 'https://' + publisher.toLowerCase() + '.gallerycdn.vsassets.io/extensions/';
  if (typeof assetUri !== 'string' || !assetUri.toLowerCase().startsWith(prefix)) return null;
  try {
    const response = await fetch(assetUri + '/Microsoft.VisualStudio.Code.Manifest', {
      redirect: 'error', signal: AbortSignal.timeout(manifestTimeoutMs)
    });
    if (response.ok) return label((await response.json()).license) || null;
  } catch { /* A missing manifest should not hide the listing. */ }
  return null;
}

export const exact = (value: number | null) => value?.toLocaleString('en-US') ?? '—';
export const stars = (value: number | null) => value === null ? '—' : '★ ' + value.toFixed(2);
export const updatedDate = (iso: string | null) => iso?.split('T')[0] ?? '—';

function searchTable(items: ReturnType<typeof summarize>[]) {
  if (!items.length) return noMatches;
  const nameWidth = 32;
  const rows = items.map(item => {
    const chars = Array.from(item.name);
    const name = chars.length > nameWidth ? chars.slice(0, nameWidth - 1).join('') + '…' : item.name;
    return [name + (item.verified ? ' ✓' : ''), stars(item.rating), exact(item.installs),
      exact(item.downloads), exact(item.ratingCount)];
  });
  const headings = ['Extension', 'Stars', 'Installs', 'Downloads', 'Ratings'];
  const widths = headings.map((title, i) => Math.max(title.length, ...rows.map(row => row[i].length)));
  const line = (row: string[]) => row.map((cell, i) => i ? cell.padStart(widths[i]) : cell.padEnd(widths[i])).join('  ');
  const lines = [line(headings)];
  rows.forEach((row, i) => lines.push(line(row), '  ' + items[i].id + (items[i].installed ? ' · Installed' : '')));
  if (items.some(item => item.verified)) lines.push('✓ Verified publisher');
  return lines.join('\n');
}

export type MarketplaceData = Awaited<ReturnType<typeof marketplace>>['data'];

export async function marketplace(options: ReturnType<typeof parseCli>, installed: LocalExtensions) {
  const { command, args } = options;
  const query = args.join(' ').trim();
  if (command === 'search') {
    const { sort, verified, minRating } = options;
    const listings = await queryGallery(query, sort);
    const matches = listings.map(item => summarize(item, installed)).filter(item =>
      (!verified || item.verified) && (minRating === undefined || (item.rating ?? -1) >= minRating));
    // The Marketplace ranks by weighted score. Sort the returned page by the displayed stars.
    if (sort === 'rating') matches.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
    const results = matches.slice(0, resultLimit);
    return { text: searchTable(results), data: { command, query, sort, results } as const };
  }
  if (command !== 'info') throw new Error('Expected ef search or ef info.');
  const listings = await queryGallery(query);
  const listing = listings.find(item =>
    (item?.publisher?.publisherName + '.' + item?.extensionName).toLowerCase() === query.toLowerCase());
  if (!listing) throw new Error('Extension not found on the Marketplace: ' + query);
  const item = summarize(listing, installed);
  const versions = Array.isArray(listing.versions) ? listing.versions.filter(v => label(v?.version)) : [];
  const stable = versions.find(v => !Array.isArray(v.properties) ||
    !v.properties.some(p => p?.key === 'Microsoft.VisualStudio.Code.PreRelease' && p.value === 'true'));
  const latest = stable ?? versions[0];
  const version = label(latest?.version) || null;
  const license = await manifestLicense(latest?.assetUri, listing.publisher.publisherName);
  const preRelease = !stable && !!version;
  const data = { command, ...item, version, license } as const;
  return { text: infoText(data, preRelease), preRelease, data };
}

function infoText(item: ReturnType<typeof summarize> & { version: string | null; license: string | null }, preRelease: boolean) {
  const installed = item.installed ? 'Yes' : 'Not in local list';
  return [
    item.name + ' · ' + item.id,
    'Publisher     ' + item.publisher + (item.verified ? ' ✓ Verified' : ''),
    'Rating        ' + stars(item.rating) + (item.rating === null ? '' : ' / 5'),
    'Installs      ' + exact(item.installs),
    'Downloads     ' + exact(item.downloads),
    'Ratings       ' + exact(item.ratingCount),
    'Last updated  ' + updatedDate(item.lastUpdated),
    'Version       ' + (item.version ?? '—') + (preRelease ? ' (pre-release)' : ''),
    'License       ' + (item.license ?? 'Unknown'),
    'Installed     ' + installed,
    item.url
  ].join('\n');
}
