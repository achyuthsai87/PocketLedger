export function readItem(memo?: string | null) {
  const match = /^Item (\d+): (.+?)(?:\nTags: (.+))?(?:\nNote: (.+))?$/.exec(memo ?? '');
  if (!match) return null;
  return { order: Number(match[1]), name: match[2]!, tags: match[3] ?? '', note: match[4] ?? '' };
}

export function itemOrder(a?: string | null, b?: string | null) {
  return (readItem(a)?.order ?? Infinity) - (readItem(b)?.order ?? Infinity);
}
