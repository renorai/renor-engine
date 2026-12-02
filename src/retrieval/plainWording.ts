/** Words that never name what a memory is about: function words and the words of asking and remembering. */
const PLAIN_STOP = new Set([
  'the', 'and', 'for', 'are', 'was', 'were', 'what', 'which', 'who', 'whom', 'whose', 'where', 'when', 'why', 'how',
  'does', 'did', 'done', 'with', 'about', 'this', 'that', 'these', 'those', 'there', 'here', 'then', 'than', 'from',
  'into', 'onto', 'over', 'your', 'yours', 'our', 'ours', 'their', 'theirs', 'his', 'her', 'hers', 'its', 'you', 'they',
  'them', 'she', 'him', 'can', 'could', 'would', 'should', 'will', 'shall', 'might', 'must', 'may', 'have', 'has', 'had',
  'been', 'being', 'not', 'any', 'all', 'some', 'just', 'also', 'very', 'really', 'again', 'still', 'now', 'ever',
  'remember', 'remind', 'recall', 'tell', 'told', 'say', 'said', 'know', 'think', 'thought', 'mean', 'meant', 'please',
  'thanks', 'hey', 'okay', 'yeah', 'yes', 'like', 'thing', 'things', 'stuff', 'something', 'anything', 'everything',
  'one', 'ones', 'get', 'got', 'let', 'lets', 'need', 'want', 'look', 'check', 'find', 'give', 'show', 'saved', 'save',
  'memory', 'memories', 'renor', 'claude', 'myself', 'yourself', 'we', 'us', 'me', 'my', 'it', 'is', 'in', 'on', 'of',
  'to', 'do', 'be', 'or', 'an', 'at', 'as', 'by', 'if', 'so', 'up', 'am', 'last', 'time', 'before', 'earlier', 'after',
  'since', 'until', 'during', 'while', 'because', 'between', 'other', 'another', 'first', 'next', 'every', 'each', 'many',
  'much', 'more', 'most', 'less', 'same', 'such', 'only', 'well', 'today', 'yesterday', 'ago', 'way', 'kind', 'sort',
]);

/** The words of `query` that could name its subject: three characters or more (a hyphenated name is one word), no stop word. */
export function contentTerms(query: string): string[] {
  const words = (query ?? '').toLowerCase().normalize('NFC').match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}_-]*/gu) ?? [];
  const out: string[] = [];
  for (const raw of words) {
    const word = raw.replace(/[-_]+$/, '').replace(/'s$/, '');
    if ([...word].length < 3 || PLAIN_STOP.has(word) || out.includes(word)) continue;
    out.push(word);
  }
  return out;
}

/** Distinct whole content words a query must share with an entity's facts before the fact boost applies. */
export const FACT_BOOST_MIN_TERMS = 2;

/**
 * True when at least FACT_BOOST_MIN_TERMS distinct (or the one, for a one-word query) content words of the query appear as WHOLE words in the facts' objects
 * or predicates. Stop words and substrings ("it" inside "commit") never count, so a long plain-wording question no longer
 * lifts every hit by noise.
 */
export function factBoostMatches(
  queryContentTerms: string[],
  facts: Array<{ object_text?: string | null; predicate?: string | null }>,
): boolean {
  const terms = [...new Set(queryContentTerms)];
  // A query with a single content word ("Acme") can only ever match one; it still counts, as a whole word. Longer queries need two.
  const needed = Math.min(FACT_BOOST_MIN_TERMS, terms.length);
  if (needed === 0) return false;
  const tokens = new Set<string>();
  for (const f of facts) {
    for (const text of [f.object_text, f.predicate]) {
      for (const w of contentTerms(text ?? '')) tokens.add(w);
    }
  }
  let matched = 0;
  for (const t of terms) {
    if (tokens.has(t) && ++matched >= needed) return true;
  }
  return false;
}
