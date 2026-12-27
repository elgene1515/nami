// Text that PostgreSQL stores exactly as sent (garp-stage1 M1).

// U+0000 is refused by PostgreSQL text columns ("invalid byte sequence"), and
// a lone UTF-16 surrogate is stored as U+FFFD, so the device's value and the
// server's would differ. Both are refused by the contract instead.
// A plain loop instead of a regex lookbehind, which older Safari and iOS
// WebViews cannot parse (self-review of the fix round).

/** True for a string PostgreSQL stores unchanged: no NUL, no broken (lone surrogate) characters. */
export function isSafeText(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === 0) return false;
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false; // high surrogate without its low half
      i++; // a valid pair
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return false; // low surrogate without a high half
    }
  }
  return true;
}

export const SAFE_TEXT_MESSAGE = 'must not contain a NUL character or broken characters';
