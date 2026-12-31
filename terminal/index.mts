import { createElement } from 'react';
import { renderToString } from 'ink';
import type { Reply } from '../src/cli/connection.js';
import { Output } from './Output.js';

// A single frame keeps scrollback intact and never takes over stdin.
export function format(reply: Reply, columns: number) {
  const maxColumns = 104;
  const width = Math.min(columns, maxColumns);
  // Let the terminal soft-wrap a long Marketplace link so it stays clickable.
  const url = 'url' in reply.data && typeof reply.data.url === 'string' ? reply.data.url : '';
  return renderToString(createElement(Output, { reply, width }), { columns: Math.max(width, url.length) });
}
