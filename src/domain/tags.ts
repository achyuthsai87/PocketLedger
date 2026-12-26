// Keep the first spelling for display, but match tags without regard to case.
export function uniqueTags(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter(value => {
    const key = value.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function parseTags(input = '') {
  return uniqueTags(input.split(',').map(s => s.trim().replace(/^#+/, '').trim().replace(/\s+/g, ' ')));
}

export function validTags(tags: unknown): boolean {
  return tags === undefined || (Array.isArray(tags) && tags.length <= 12 &&
    tags.every(t => typeof t === 'string' && t.length <= 40 && !t.includes(',') && parseTags(t)[0] === t) &&
    uniqueTags(tags).length === tags.length);
}
