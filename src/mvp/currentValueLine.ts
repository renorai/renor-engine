/**
 * Current-value answer line (RENOR_CURRENT_VALUE_LINE, replay-sweep lever current-value-answer-line, off by default).
 * Agents act on a correctly retrieved value only some of the time, so with the flag on a get_context reply that carries
 * a current fact gets one extra field, `currentValue`, at the top: "Current value (supersedes older): <subject> <predicate>: <object>".
 * It restates the first (best-ranked) current fact; nothing is removed or reordered. No model call, at most about 60 tokens.
 * Unset leaves every served byte identical.
 */
export const CURRENT_VALUE_LINE_FLAG = 'RENOR_CURRENT_VALUE_LINE';

/** Longest fact text the line repeats, so the line stays within its token allowance. */
export const CURRENT_VALUE_MAX_CHARS = 200;

/** On only for 1, true, yes or on. */
export function currentValueLineEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env[CURRENT_VALUE_LINE_FLAG] ?? '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

/** The reply with `currentValue` first when it has a current fact; the same object when it has none. */
export function applyCurrentValueLine<R extends Record<string, unknown>>(reply: R): R {
  const facts = reply.facts;
  if (!Array.isArray(facts)) return reply;
  const fact = facts[0] as { subject?: unknown; predicate?: unknown; object?: unknown } | undefined;
  if (!fact || typeof fact.object !== 'string' || fact.object.trim() === '') return reply;
  const label = [fact.subject, fact.predicate].filter((part): part is string => typeof part === 'string' && part !== '').join(' ');
  const text = `${label ? `${label}: ` : ''}${fact.object.trim()}`;
  const clipped = text.length > CURRENT_VALUE_MAX_CHARS ? `${text.slice(0, CURRENT_VALUE_MAX_CHARS - 1)}…` : text;
  return { currentValue: `Current value (supersedes older): ${clipped}`, ...reply } as R;
}
