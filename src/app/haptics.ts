// Feedback is optional. A blocked vibration must never interrupt a gesture.
export function quickFeedback(event: 'open' | 'move' | 'choose') {
  try {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate({open: 10, move: 8, choose: 16}[event]);
      return;
    }
    // WebKit can provide system feedback for switch activation on touch devices.
    // This is best effort and depends on iOS version and system settings.
    if (!navigator.maxTouchPoints) return;
    const input = document.createElement('input');
    if (!('switch' in input)) return;
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    const label = document.createElement('label');
    label.hidden = true;
    label.append(input);
    document.body.append(label);
    try {
      label.click();
    } finally {
      label.remove();
    }
  } catch {
    // Keep the visual feedback when hardware feedback isn't available.
  }
}
