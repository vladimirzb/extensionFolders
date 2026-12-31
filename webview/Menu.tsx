import type { KeyboardEvent, ReactNode } from 'react';

function navigate(event: KeyboardEvent<HTMLDivElement>) {
  // Let the browser close the popover on Escape without closing the page behind it.
  event.stopPropagation();
  const menu = event.currentTarget;
  const items = [...menu.querySelectorAll('button')];
  const index = items.findIndex(item => item === event.target);
  switch (event.key) {
    case 'ArrowDown': (items[index + 1] ?? items[0]).focus(); break;
    case 'ArrowUp': items.at(index - 1)?.focus(); break;
    case 'Home': items[0].focus(); break;
    case 'End': items.at(-1)?.focus(); break;
    case 'Tab': return menu.hidePopover();
    default: return;
  }
  event.preventDefault();
}

export function Menu({ id, label, onOpen, children }: {
  id: string; label: string; onOpen?: () => void; children: ReactNode;
}) {
  return <div id={id} className="sidebar-menu" popover="auto" role="menu" tabIndex={-1} aria-label={label}
    onPointerDown={event => event.stopPropagation()} onKeyDown={navigate}
    onBlur={event => { if (!event.relatedTarget) event.currentTarget.hidePopover(); }}
    onToggle={event => {
      if (event.newState !== 'open') return;
      onOpen?.();
      const menu = event.currentTarget;
      (menu.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? menu.querySelector('button'))?.focus();
    }}>
    {children}
  </div>;
}
