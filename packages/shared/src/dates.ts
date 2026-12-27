// Calendar dates ('YYYY-MM-DD') are what the user picks: no time, no time zone.
// Timestamps are ISO-8601 UTC strings ('2026-12-22T05:11:00.123Z'), display only.

const CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_Z_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const PG_OR_ISO_RE =
  /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}(?::?\d{2})?)?$/;

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = CALENDAR_DATE_RE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Today's calendar date by the device's own clock and time zone. */
export function todayLocal(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * A timestamp as sent over the wire: ISO-8601, UTC, ending in Z, and a real
 * moment. JavaScript rolls "2026-02-30" over to March 2 and accepts year 0000
 * and hour 24, which PostgreSQL refuses, so the parsed value must give back
 * the same date and time (garp-stage1 M1), in years 1 to 9999.
 */
export function isIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_Z_RE.test(value)) return false;
  const t = Date.parse(value);
  if (Number.isNaN(t)) return false;
  const back = new Date(t).toISOString();
  return back.slice(0, 19) === value.slice(0, 19) && Number(value.slice(0, 4)) >= 1;
}

export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}

/**
 * Turns any timestamp form PostgreSQL or a client may produce into the wire form
 * '2026-12-22T05:11:00.123Z' (millisecond precision).
 * Accepts '2026-12-22 05:11:00.123456+00', '2026-12-22T05:11:00+08:00', '...Z' and Date.
 */
export function normalizeTimestamp(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error('Invalid date');
    return value.toISOString();
  }
  const m = PG_OR_ISO_RE.exec(value.trim());
  if (!m) throw new Error(`Not a timestamp: ${value}`);
  const [, date, time, fracRaw, tzRaw] = m;
  const frac = fracRaw ? fracRaw.slice(0, 4).padEnd(4, '0') : '.000';
  let tz = tzRaw ?? 'Z';
  if (tz !== 'Z' && !tz.includes(':')) {
    tz = tz.length === 3 ? `${tz}:00` : `${tz.slice(0, 3)}:${tz.slice(3)}`;
  }
  const parsed = new Date(`${date}T${time}${frac}${tz}`);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Not a timestamp: ${value}`);
  return parsed.toISOString();
}
