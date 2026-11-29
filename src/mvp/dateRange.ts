/**
 * search_memory's optional `since` / `until` arguments: keep only hits whose own date (`session_date`, the one the hit
 * already shows) falls inside the range. No model call, nothing saved or ranked differently. A hit with no date is left
 * out only when a range is given; without `since` and `until` the page is returned untouched.
 */

export type DateRange = { since?: number; until?: number };

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;

/** The instant of an ISO date or date-time. A date alone is that day in UTC: `since` starts it, `until` ends it. */
function parseBound(value: string, name: string, end: boolean): number {
  const trimmed = value.trim();
  if (!DATE_ONLY.test(trimmed) && !DATE_TIME.test(trimmed)) throw new Error(`${name} must be an ISO date (2026-11-03) or date-time (2026-11-03T09:30:00Z); got "${value}".`);
  const time = DATE_ONLY.test(trimmed)
    ? Date.parse(`${trimmed}T00:00:00Z`) + (end ? 86_400_000 - 1 : 0)
    : Date.parse(/(Z|[+-]\d{2}:\d{2})$/.test(trimmed) ? trimmed : `${trimmed}Z`);
  if (Number.isNaN(time)) throw new Error(`${name} must be an ISO date (2026-11-03) or date-time (2026-11-03T09:30:00Z); got "${value}".`);
  return time;
}

/** The range the caller asked for, or undefined when they gave none. Throws a plain message for a malformed value or an empty range. */
export function parseDateRange(since?: string, until?: string): DateRange | undefined {
  if (since === undefined && until === undefined) return undefined;
  const range: DateRange = {};
  if (since !== undefined) range.since = parseBound(since, 'since', false);
  if (until !== undefined) range.until = parseBound(until, 'until', true);
  if (range.since !== undefined && range.until !== undefined && range.since > range.until) throw new Error('since must not be after until.');
  return range;
}

/** The hits dated inside the range, in their order. Undated and unparseable dates are excluded. */
export function filterByDateRange<T extends { session_date?: string }>(hits: T[], range: DateRange): T[] {
  return hits.filter(hit => {
    if (hit.session_date === undefined) return false;
    const date = DATE_ONLY.test(hit.session_date) ? Date.parse(`${hit.session_date}T00:00:00Z`) : Date.parse(hit.session_date);
    if (Number.isNaN(date)) return false;
    return (range.since === undefined || date >= range.since) && (range.until === undefined || date <= range.until);
  });
}
