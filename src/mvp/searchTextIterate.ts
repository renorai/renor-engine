import { FTS_STOP_WORDS } from '../retrieval/keyword.js';

/**
 * search_text's second look (RENOR_RECALL_AGENTIC_GREP, issue #2072). An agent that greps a plain file reads what it found and
 * greps again with the file's own words; a memory saved in other words than the question is reached that way (multi-hop).
 * One extra keyword search per call, no model call: the question plus the distinctive words of the best hits, its hits placed
 * after every direct hit and the page never longer than top_k. Unset leaves every served byte identical.
 */
export const RECALL_AGENTIC_GREP_FLAG = 'RENOR_RECALL_AGENTIC_GREP';

/** On only for 1, true, yes or on. */
export function recallAgenticGrepEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env[RECALL_AGENTIC_GREP_FLAG] ?? '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

/** The best matches read for terms, and the most terms added to the question. */
export const EXPAND_SOURCES = 3;
export const EXPAND_TERMS = 8;
const MIN_LENGTH = 5;

const tokens = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * The distinctive words of the top matches that the question does not use: at least five letters, no stop word, no
 * number. A word is the more distinctive the fewer of the matches' own words it shares a count with (a word in every
 * match is the topic, not a rare detail) and the longer it is; ties break alphabetically, so the order is the same on every call.
 */
export function expansionTerms(query: string, texts: ReadonlyArray<string>, limit: number = EXPAND_TERMS): string[] {
  const asked = new Set(tokens(query).filter(w => !FTS_STOP_WORDS.has(w)));
  const sets = texts.map(text => new Set(tokens(text)));
  // The matches read are the ones that share the question's rarest words (a word few of the matches hold counts most): the
  // top three by that overlap, not simply the first three, which can be matches of the question's common words.
  const df = new Map<string, number>();
  for (const set of sets) for (const w of asked) if (set.has(w)) df.set(w, (df.get(w) ?? 0) + 1);
  const overlap = (set: Set<string>): number => { let n = 0; for (const w of asked) if (set.has(w)) n += Math.log(1 + sets.length / df.get(w)!); return n; };
  const top = sets.map((set, i) => ({ set, i, o: overlap(set) })).sort((a, b) => b.o - a.o || a.i - b.i).slice(0, EXPAND_SOURCES).filter(x => x.o > 0);
  const inMatches = new Map<string, number>();
  for (const { set } of top) for (const word of set) {
    if (word.length < MIN_LENGTH || tokens(query).includes(word) || FTS_STOP_WORDS.has(word) || /^\p{N}+$/u.test(word)) continue;
    inMatches.set(word, (inMatches.get(word) ?? 0) + 1);
  }
  const weight = (word: string): number => word.length / (1 + inMatches.get(word)! * 0.5);
  return [...inMatches.keys()].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1)).slice(0, Math.max(0, limit));
}

/** The FTS expression of the one extra search: the question's words and the added ones, or an OR over the words alone. */
export function expansionMatch(query: string, terms: ReadonlyArray<string>): string {
  const all = [...new Set([...tokens(query).filter(w => !FTS_STOP_WORDS.has(w)), ...terms])];
  return all.map(term => `"${term.replace(/"/g, '""')}"`).join(' OR ');
}

/** The FTS expression and the query words of the second search for these hits, or null when they hold no new vocabulary. */
export function secondLook(query: string, hits: ReadonlyArray<{ text: string }>): { match: string; query: string } | null {
  const terms = expansionTerms(query, hits.map(hit => hit.text));
  return terms.length === 0 ? null : { match: expansionMatch(query, terms), query: [query, ...terms].join(' ') };
}

/** The direct hits, then the extra ones that are not already there, cut to topK. */
export function appendNew<T extends { notePath: string; headingPath?: string; text: string }>(direct: T[], extra: T[], topK: number): T[] {
  const key = (hit: T) => `${hit.notePath}\u0000${hit.headingPath ?? ''}\u0000${hit.text}`;
  const seen = new Set(direct.map(key));
  const out = [...direct];
  for (const hit of extra) {
    if (out.length >= topK) break;
    if (!seen.has(key(hit))) { seen.add(key(hit)); out.push(hit); }
  }
  return out;
}
