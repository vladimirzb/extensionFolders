import { Box, Text } from 'ink';
import { maxRating } from '../src/cli/args';
import { exact, label, noMatches, stars, updatedDate, type MarketplaceData } from '../src/cli/marketplace';

type Search = Extract<MarketplaceData, { command: 'search' }>;
type Info = Extract<MarketplaceData, { command: 'info' }>;
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const count = (n: number | null) => n === null ? '—' : compact.format(n);
const columns = { stars: 8, installs: 11, downloads: 12, ratings: 10 };
const minTableWidth = 68;
const maxCardWidth = 64;

function Metrics({ item }: { item?: Search['results'][number] }) {
  return <Box flexShrink={0}>
    <Text color={item ? 'yellow' : undefined}>{(item ? stars(item.rating) : 'Stars').padStart(columns.stars)}</Text>
    <Text>{(item ? count(item.installs) : 'Installs').padStart(columns.installs)}</Text>
    <Text>{(item ? count(item.downloads) : 'Downloads').padStart(columns.downloads)}</Text>
    <Text>{(item ? count(item.ratingCount) : 'Ratings').padStart(columns.ratings)}</Text>
  </Box>;
}

export function Results({ data, width }: { data: Search; width: number }) {
  const { results, query, sort } = data;
  const table = width >= minTableWidth;
  return <Box flexDirection="column">
    <Box flexWrap="wrap" columnGap={2} justifyContent="space-between">
      <Text bold><Text color="cyan">Marketplace  /  </Text>{label(query)}</Text>
      <Text dimColor>{results.length} {results.length === 1 ? 'result' : 'results'} · {sort}</Text>
    </Box>
    {!results.length && <Text>{noMatches}</Text>}
    {table && results.length > 0 && <Box marginTop={1} justifyContent="space-between">
      <Text bold>Extension</Text><Metrics />
    </Box>}
    {results.length > 0 && <Text dimColor>{'─'.repeat(width)}</Text>}
    {results.map(item => <Box key={item.id} flexDirection="column" marginBottom={table ? 0 : 1}>
      <Box>
        <Box flexGrow={1} gap={1}>
          <Text bold wrap="truncate-end">{item.name}</Text>
          {item.verified && <Box flexShrink={0}><Text color="cyan">◆</Text></Box>}
        </Box>
        {table && <Metrics item={item} />}
      </Box>
      <Box flexWrap="wrap" columnGap={2}>
        <Text dimColor>{item.id}</Text>
        {item.installed && <Text color="green">✓ Installed</Text>}
      </Box>
      {!table && <Box flexWrap="wrap" columnGap={2}>
        <Text color="yellow">{stars(item.rating)}</Text>
        <Text>{count(item.ratingCount)} ratings</Text>
        <Text>{count(item.installs)} installs</Text>
        <Text>{count(item.downloads)} downloads</Text>
      </Box>}
    </Box>)}
    {results.some(item => item.verified) && <Box marginTop={table ? 1 : 0}>
      <Text dimColor><Text color="cyan">◆</Text> Verified publisher</Text>
    </Box>}
  </Box>;
}

export function Details({ item, preRelease, width }: { item: Info; preRelease: boolean; width: number }) {
  const installed = item.installed ? '✓ Installed' : 'Not in local list';
  const rating = item.rating === null ? 'Unrated' : '★'.repeat(Math.round(item.rating)).padEnd(maxRating, '☆') + '  ' + item.rating.toFixed(2);
  return <Box flexDirection="column">
    <Box flexDirection="column" width={Math.min(width, maxCardWidth)} borderStyle="round" borderColor="cyan" paddingX={1}>
      <Box flexWrap="wrap" justifyContent="space-between" columnGap={1}>
        <Text bold>{item.name}</Text>
        <Text color={item.installed ? 'green' : undefined}>{installed}</Text>
      </Box>
      <Text dimColor>{item.id}</Text>
      <Text>{item.publisher}{item.verified && <Text color="cyan"> ◆ Verified</Text>}</Text>
      <Box flexDirection="column" marginY={1}>
        <Text><Text color="yellow" bold>{rating}</Text>  <Text dimColor>{exact(item.ratingCount)} ratings</Text></Text>
        <Box flexWrap="wrap" columnGap={3}>
          <Text>{exact(item.installs)} installs</Text>
          <Text>{exact(item.downloads)} downloads</Text>
        </Box>
      </Box>
      <Text><Text dimColor>Version   </Text>{item.version ?? '—'}{preRelease && ' (pre-release)'}</Text>
      <Text><Text dimColor>License   </Text>{item.license ?? 'Unknown'}</Text>
      <Text><Text dimColor>Updated   </Text>{updatedDate(item.lastUpdated)}</Text>
    </Box>
    <Text color="cyan" underline wrap="hard">{item.url}</Text>
  </Box>;
}
