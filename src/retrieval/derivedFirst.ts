/** What a hit gains when it comes from a derived note (a distilled digest or summary) rather than a raw session record. */
export const DERIVED_FIRST_BOOST = 0.1;

/**
 * RENOR_DERIVED_FIRST (default off, a research lever, lever `derived-before-episodic-rank`): `1`, `on`, `true` or `yes`
 * ranks distilled notes ahead of raw session records. Unset or anything else: the rank is unchanged.
 */
export function derivedFirstEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return ['1', 'on', 'true', 'yes'].includes((env.RENOR_DERIVED_FIRST ?? '').trim().toLowerCase());
}

const DERIVED_KINDS = new Set(['digest', 'summary', 'notes', 'observation', 'observations', 'fact', 'facts', 'derived']);

/** True for a running-notes digest ("Notes: ..." as capture saves it) or a note whose frontmatter `kind`/`type` says it is distilled. */
export function isDerivedNote(text: string, frontmatterJson: string | undefined): boolean {
  if (text.trimStart().startsWith('Notes:')) return true;
  if (!frontmatterJson) return false;
  try {
    const fm = JSON.parse(frontmatterJson) as Record<string, unknown>;
    return ['kind', 'type'].some(k => typeof fm[k] === 'string' && DERIVED_KINDS.has((fm[k] as string).toLowerCase()));
  } catch { return false; }
}
