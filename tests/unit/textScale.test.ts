import { describe, expect, it } from 'vitest';
import { textScaleFor } from '@/app/textScale';
import { scaleFontSizes } from '@/app/textScaleCss';

describe('text size', () => {
  it('follows iOS body text from its default 17 px, within phone-friendly limits', () => {
    expect(textScaleFor(17)).toBe(1);
    expect(textScaleFor(19)).toBe(1.118);
    expect(textScaleFor(53)).toBe(1.353); // accessibility sizes are capped
    expect(textScaleFor(10)).toBe(0.824);
    expect(textScaleFor(NaN)).toBe(1);
  });

  it('scales every literal font size in the built CSS, and nothing else', () => {
    const css = '.a{font-size:17px}.b{font-size:.75rem;width:17px}:root{--text-sm:15px;--type-row:400 17px/1.3 var(--font-sans)}.c{font:600 13px system-ui}.d{font-size:1em;padding:12px}';
    expect(scaleFontSizes(css)).toBe('.a{font-size:calc(17px * var(--ts, 1))}.b{font-size:calc(.75rem * var(--ts, 1));width:17px}:root{--text-sm:calc(15px * var(--ts, 1));--type-row:400 calc(17px * var(--ts, 1))/1.3 var(--font-sans)}.c{font:600 calc(13px * var(--ts, 1)) system-ui}.d{font-size:1em;padding:12px}');
  });
});
