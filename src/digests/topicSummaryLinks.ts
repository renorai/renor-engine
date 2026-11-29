/**
 * Evidence-linked topic summaries (RENOR_TOPIC_SUMMARY_LINKS, replay-sweep lever evidence-linked-topic-summaries, off by default).
 * A write-time digest row summarises a note; with the flag on the digest hit also names the notes its rows came from, so the
 * reader can follow a summary to the raw record (read_memory) for a multi-hop question. Read side only: no model call and no
 * new write-time spend. Unset leaves every served byte identical.
 */
export const TOPIC_SUMMARY_LINKS_FLAG = 'RENOR_TOPIC_SUMMARY_LINKS';

/** Most source notes the line names, so it stays a small, fixed cost. */
export const TOPIC_SUMMARY_MAX_SOURCES = 8;

/** On only for 1, true, yes or on. */
export function topicSummaryLinksEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.RENOR_TOPIC_SUMMARY_LINKS ?? '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

/** The distinct note paths of the rendered rows, in first-seen order. */
export function uniqueSources(rows: Array<{ notePath: string }>): string[] {
  return [...new Set(rows.map(row => row.notePath).filter(path => typeof path === 'string' && path !== ''))];
}

/** "\nSources: a.md, b.md" (empty for no source, so the text is unchanged). */
export function topicSummarySourcesLine(sources: string[]): string {
  if (sources.length === 0) return '';
  const shown = sources.slice(0, TOPIC_SUMMARY_MAX_SOURCES);
  const more = sources.length - shown.length;
  return `\nSources (open with read_memory): ${shown.join(', ')}${more > 0 ? `, +${more} more` : ''}`;
}
