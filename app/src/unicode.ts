// Preserve existing UTF-16 budgets without cutting a surrogate pair in
// half. Normalize an already-unpaired surrogate (e.g. legacy restored
// profile text) for JSON/URI encoding. No TextEncoder/new String API needed.
export function clipUnicodeUnits(text: string, maxUnits: number): string {
  if (typeof text !== 'string' || typeof maxUnits !== 'number' || Number.isNaN(maxUnits) || maxUnits <= 0) return '';
  let clipped = '';
  for (const scalar of text) {
    if (clipped.length + scalar.length > maxUnits) break;
    const cp = scalar.codePointAt(0)!;
    clipped += cp >= 0xd800 && cp <= 0xdfff ? '\uFFFD' : scalar;
  }
  return clipped;
}
