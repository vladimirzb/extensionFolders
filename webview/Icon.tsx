import { useState } from 'react';

const paths: Record<string, string> = {
  arrow: 'M6 3l5 5-5 5',
  search: 'M11.5 6.5a5 5 0 1 1-10 0 5 5 0 1 1 10 0M10 10l4.5 4.5',
  close: 'M4 4l8 8m0-8-8 8',
  add: 'M2 8h12M8 2v12',
  pin: 'M5 1.7h6L10 7l3 3H3l3-3zM8 10v4.5',
  go: 'M3 8h10m-5-5 5 5-5 5',
  back: 'M13 8H3m5-5-5 5 5 5',
  external: 'M8 2h6v6M14 2l-8 8M6 3H2v11h11v-4',
  account: 'M15 8A7 7 0 1 1 1 8a7 7 0 1 1 14 0M10.5 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M3.5 13a4.8 4.8 0 0 1 9 0',
  check: 'M2 8l4 4 8-8',
  copy: 'M6 5h8v9H6zM2 11V2h8',
  switch: 'M2 5h12l-3-3M14 11H2l3 3',
  cloud: 'M4 13a3 3 0 0 1-.5-6A4.5 4.5 0 0 1 12.4 6a3.5 3.5 0 0 1 0 7Z',
  sync: 'M14 6A6.2 6.2 0 0 0 3 4M14 2v4h-4M2 10a6.2 6.2 0 0 0 11 2M2 14v-4h4',
  configure: 'M2 4h3m4 0h5M2 12h6m4 0h2M5 4a2 2 0 1 0 4 0 2 2 0 1 0-4 0M8 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  history: 'M2 6A6.2 6.2 0 1 1 2 10M2 2v4h4M8 4.5V8l2.5 1.5',
  download: 'M8 1.5v9M4.5 7 8 10.5 11.5 7M2 10.5V14h12v-3.5',
  upload: 'M8 10.5v-9M4.5 5 8 1.5 11.5 5M2 10.5V14h12v-3.5',
  device: 'M1.5 2h13v9h-13zM8 11v3M5 14h6',
  info: 'M14.5 8A6.5 6.5 0 1 1 1.5 8a6.5 6.5 0 1 1 13 0M8 7v4M8 4.5v.3',
  sparkle: 'M6 4l1.5 4L11 9.5 7.5 11 6 15l-1.5-4L1 9.5 4.5 8zM12 1v5M9.5 3.5h5',
  folder: 'M1.5 13V3H6l2 2h6.5v8z',
  'folder-code': 'M1.5 13V3H6l2 2h6.5v8zM6.5 7.5 5 9l1.5 1.5M9.5 7.5 11 9l-1.5 1.5',
  'folder-opened': 'M1.5 13V3H6l2 2h5v2M1.5 13l2-6H15l-2 6z',
  layers: 'M1 5l7-3.5L15 5 8 8.5zM1 8l7 3.5L15 8M1 11l7 3.5 7-3.5',
  extensions: 'M2 3h4.5v4.5H2zM2 9.5h4.5V14H2zM8.5 9.5H13V14H8.5zM8 4l3.5-3L15 4l-3.5 3.5z'
};

export function Icon({ name }: { name: string }) {
  const [failed, setFailed] = useState<string>();
  if (!Object.hasOwn(paths, name) && failed !== name) {
    return <img src={name} alt="" width="16" height="16" loading="lazy" draggable={false} onError={() => setFailed(name)} />;
  }
  return <svg viewBox="0 0 16 16" aria-hidden="true" className={name.startsWith('folder') ? 'folder-icon' : undefined}>
    <path d={failed === name ? paths.extensions : paths[name]} />
  </svg>;
}
