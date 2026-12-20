import type { PointerEvent as ReactPointerEvent } from 'react';

/**
 * Follows the pointer from a press until it is let go: `move` gets the distance from the start, `done` runs at the end.
 * While it runs <html> carries `dragging` (no text selection, iframes don't swallow the pointer – styles.css).
 */
export function dragFrom(e: ReactPointerEvent, move: (dx: number, dy: number) => void, done?: () => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  const x0 = e.clientX;
  const y0 = e.clientY;
  const root = document.documentElement;
  const mv = (ev: PointerEvent) => move(ev.clientX - x0, ev.clientY - y0);
  const up = () => {
    removeEventListener('pointermove', mv);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', up);
    root.classList.remove('dragging');
    done?.();
  };
  addEventListener('pointermove', mv);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
  root.classList.add('dragging');
}

/** A number kept in localStorage (0 when unset or unreadable). */
export const savedNumber = (key: string) => {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
};
export const saveNumber = (key: string, v: number) => {
  try {
    if (v) localStorage.setItem(key, String(Math.round(v)));
    else localStorage.removeItem(key);
  } catch {
    /* private mode */
  }
};
