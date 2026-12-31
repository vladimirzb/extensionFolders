import { useEffect, useRef, type PointerEvent } from 'react';

const scrollEdge = 22;
const scrollStep = 9;
const dragThreshold = 4;

export function useMarquee(selected: Set<string>, onSelect: (ids: Set<string>) => void) {
  const rectangle = useRef<HTMLDivElement>(null);
  const cancel = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => cancel.current?.(), []);

  function start(event: PointerEvent) {
    const origin = event.target;
    if (event.button !== 0 || !event.isPrimary || event.pointerType === 'touch' || !(origin instanceof HTMLElement) ||
        origin.closest('.entry, .arrow, .description, button, input, label, .actions')) return;

    const box = rectangle.current!;
    const additive = event.ctrlKey || event.metaKey || event.shiftKey;
    const entries = [...document.querySelectorAll<HTMLElement>('.entry[draggable="true"]')];
    // Anchor the start to the page and the pointer to the window so dragging past an edge can scroll.
    const startY = event.pageY;
    let x = event.clientX, y = event.clientY, frame = 0;
    let previous = selected;
    origin.setPointerCapture(event.pointerId);

    function draw() {
      const left = Math.min(event.clientX, x), right = Math.max(event.clientX, x);
      const top = Math.min(startY - scrollY, y), bottom = Math.max(startY - scrollY, y);
      // Move the rectangle every frame, but render rows only when the selection changes.
      Object.assign(box.style, { left: left + 'px', top: top + 'px', width: right - left + 'px', height: bottom - top + 'px' });
      const next = new Set<string>();
      for (const entry of entries) {
        const id = entry.parentElement!.dataset.id!;
        const rect = entry.getBoundingClientRect();
        const hit = rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom;
        if (hit || (additive && selected.has(id))) next.add(id);
      }
      if (next.size !== previous.size || [...next].some(id => !previous.has(id))) {
        previous = next;
        onSelect(next);
      }
      const before = scrollY;
      if (y < scrollEdge) window.scrollBy(0, -scrollStep);
      else if (y > innerHeight - scrollEdge) window.scrollBy(0, scrollStep);
      if (scrollY !== before) frame = requestAnimationFrame(draw);
    }

    const finish = (cancelled: boolean) => {
      cancelAnimationFrame(frame);
      document.onpointermove = document.onpointerup = document.onpointercancel = null;
      cancel.current = undefined;
      if (origin.hasPointerCapture(event.pointerId)) origin.releasePointerCapture(event.pointerId);
      if (box.hidden) {
        if (!cancelled && !additive && !origin.closest('.row')) onSelect(new Set());
        return;
      }
      box.hidden = true;
      if (cancelled) return onSelect(selected);
      // A mouse release on the original row would otherwise open it.
      const suppress = (click: MouseEvent) => click.stopPropagation();
      document.addEventListener('click', suppress, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', suppress, true), 0);
    };

    document.onpointermove = move => {
      x = move.clientX;
      y = move.clientY;
      if (box.hidden && Math.hypot(x - event.clientX, y - event.clientY) < dragThreshold) return;
      box.hidden = false;
      cancelAnimationFrame(frame);
      draw();
    };
    document.onpointerup = () => finish(false);
    document.onpointercancel = cancel.current = () => finish(true);
  }
  return { rectangle, start, cancel };
}
