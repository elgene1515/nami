// The PostgreSQL error code (SQLSTATE) of a failed query, if there is one.
// PGlite puts it on the error as `code`; Drizzle may wrap that error (`cause`).

/** The five-character SQLSTATE of a database error, or null for any other error. */
export function sqlState(err: unknown): string | null {
  let e: unknown = err;
  for (let depth = 0; depth < 4 && e && typeof e === 'object'; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return null;
}

/** The database message of that error (for a short, readable reason). */
export function sqlMessage(err: unknown): string {
  let e: unknown = err;
  for (let depth = 0; depth < 4 && e && typeof e === 'object'; depth++) {
    if (typeof (e as { code?: unknown }).code === 'string' && e instanceof Error) return e.message;
    e = (e as { cause?: unknown }).cause;
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * Errors about the values of one change: class 22 (data exception, e.g. a
 * value out of range), 23502 (not null) and 23514 (CHECK). That change is
 * refused (and logged) and the rest of the push goes on. Every other error
 * fails the whole request, so the device keeps the change and retries it:
 * a lost connection, a serialization failure (40001), a deadlock (40P01),
 * and also the other class 23 errors, 23505 (unique) and 23503 (foreign
 * key), which on Nami's tables come from the database's state (for example
 * a counter behind its rows), not from the values (garp-recheck R1).
 */
export const VALUE_ERROR_CODES: ReadonlySet<string> = new Set(['23502', '23514']);

export function isDataError(err: unknown): boolean {
  const code = sqlState(err);
  return code !== null && (code.startsWith('22') || VALUE_ERROR_CODES.has(code));
}
