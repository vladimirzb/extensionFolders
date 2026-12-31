import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { iconSize, type IconChoices } from '../src/sidebar/messages';

const formats = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
const maxFileMB = 5;
const bytesPerMB = 1_048_576;
const fileHint = 'Choose a PNG, JPEG, WebP or SVG up to ' + maxFileMB + ' MB.';

function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  const grid = event.currentTarget.parentElement!;
  const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  const steps: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -columns, ArrowDown: columns };
  if (!Object.hasOwn(steps, event.key)) return;
  event.preventDefault();
  grid.querySelectorAll('button')[index + steps[event.key]]?.focus();
}

export function IconPicker({ choices, onPick, onClose }: {
  choices: IconChoices; onPick: (icon?: string) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const { icons, automatic, current } = choices;
  const custom = current?.startsWith('data:image/png;base64,');
  const term = query.trim().toLowerCase();
  const filtered = icons.filter(icon => [icon.name, ...icon.aliases].some(name => name.toLowerCase().includes(term)));
  const exact = filtered.find(icon => icon.name.toLowerCase() === term || icon.aliases.includes(term));
  if (exact) filtered.unshift(...filtered.splice(filtered.indexOf(exact), 1));

  useLayoutEffect(() => {
    dialog.current!.showModal();
    dialog.current!.querySelector('input')!.focus();
  }, []);

  async function upload(file?: File) {
    if (!file) return;
    if (!formats.includes(file.type) || file.size > maxFileMB * bytesPerMB) return setError(fileHint);
    let url: string | undefined;
    try {
      url = URL.createObjectURL(file);
      const image = new Image();
      image.src = url;
      await image.decode();
      if (!dialog.current?.open) return;
      if (!image.naturalWidth || !image.naturalHeight) return setError('Choose an image with a visible width and height.');
      // Only the small PNG travels with the synced library. The original file stays on this machine.
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = iconSize;
      const ctx = canvas.getContext('2d')!;
      const scale = iconSize / Math.max(image.naturalWidth, image.naturalHeight);
      const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, (iconSize - w) / 2, (iconSize - h) / 2, w, h);
      onPick(canvas.toDataURL('image/png'));
    } catch {
      setError('Could not read that image. ' + fileHint);
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }

  return <dialog className="icon-picker" ref={dialog} aria-labelledby="icon-title" onClose={onClose}
    data-vscode-context='{"webviewSection":"controls"}' onPointerDown={event => event.stopPropagation()}
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
    <header>
      <strong id="icon-title" title={choices.label}>Icon for {choices.label}</strong>
      <button aria-label="Close" title="Close (Esc)" onClick={onClose}>×</button>
    </header>
    <input aria-label="Search icons" placeholder="Search icons" value={query}
      onChange={event => setQuery(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter' && filtered.length) onPick(filtered[0].name);
        if (event.key === 'ArrowDown') dialog.current?.querySelector<HTMLButtonElement>('.icon-grid button')?.focus();
      }} />
    <div className="icon-actions">
      <button title="Choose an icon automatically from the folder name and its extensions"
        aria-pressed={!current} onClick={() => onPick()}>
        {automatic && <img src={automatic} alt="" />}Automatic
      </button>
      <button aria-pressed={!!custom} title={fileHint} onClick={() => input.current?.click()}>
        {custom && <img src={current} alt="" />}Custom image…
      </button>
      <input type="file" hidden ref={input} accept={formats.join(',')} onChange={event => {
        void upload(event.target.files?.[0]);
        event.target.value = '';
      }} />
    </div>
    {error && <div role="alert">{error}</div>}
    <div className="icon-grid">
      {filtered.map((icon, index) => <button key={icon.name} title={icon.name} aria-label={icon.name}
        aria-pressed={current === icon.name} onKeyDown={event => navigate(event, index)} onClick={() => onPick(icon.name)}>
        <img src={icon.src} alt="" />
      </button>)}
      {!filtered.length && <span role="status">No matching icons</span>}
    </div>
    <small>Custom thumbnails are saved with your folders and sync when enabled.</small>
  </dialog>;
}
