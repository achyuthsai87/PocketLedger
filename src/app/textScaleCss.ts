/** Multiplies every literal font size in built CSS by --ts (see textScale.ts and vite.config.ts). */
export function scaleFontSizes(css: string): string {
  const scaled = (n: string) => `calc(${n} * var(--ts, 1))`;
  return css
    // font-size: 17px / 1.0625rem
    .replace(/(font-size:\s*)(\d*\.?\d+(?:px|rem))(?=\s*[;}!])/g, (_m, p: string, n: string) => p + scaled(n))
    // font shorthands and type tokens: "600 17px/1.3 ..." or "400 13px ..."
    .replace(/((?:^|[;{\s])(?:font|--type-[\w-]+):\s*(?:[\w-]+\s+)*?)(\d*\.?\d+px)(?=[\s/])/g, (_m, p: string, n: string) => p + scaled(n))
    // Tailwind's size tokens: --text-sm: 15px
    .replace(/(--text-[\w-]+:\s*)(\d*\.?\d+(?:px|rem))(?=\s*[;}])/g, (_m, p: string, n: string) => p + scaled(n));
}
