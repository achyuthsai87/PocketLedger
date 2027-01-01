import type { KeyboardEvent } from 'react';

// Use the same click paths as touch so confirmation and validation still run.
export function groupKeys(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const group = event.currentTarget;
  const radio = group.getAttribute('role') === 'radiogroup';
  const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('button:enabled'));
  const index = buttons.findIndex(button => button === event.target);
  if (index < 0) return;
  let next: number;
  switch (event.key) {
    case 'Home': next = 0; break;
    case 'End': next = buttons.length - 1; break;
    case 'ArrowDown': next = index + 1; break;
    case 'ArrowUp': next = index - 1; break;
    case 'ArrowRight':
    case 'ArrowLeft':
      if (!radio) return;
      next = index + ((event.key === 'ArrowRight') !== (getComputedStyle(group).direction === 'rtl') ? 1 : -1);
      break;
    default: return;
  }
  event.preventDefault();
  event.stopPropagation();
  const target = buttons[(next + buttons.length) % buttons.length]!;
  target.focus();
  if (group.scrollWidth > group.clientWidth) {
    target.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'instant' });
  }
  if (radio && target !== buttons[index]) target.click();
}
