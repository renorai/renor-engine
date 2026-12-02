import type Database from '../db/sqlite';
import { normalizeScope, scopeSpellings } from '../mvp/scope.js';
import { readsAsCorrection } from '../mvp/inferReplaces.js';
import { predicateKey, stem, subjectWords } from './autoCorrection.js';

/**
 * Memory feedback (default ON; RENOR_MEMORY_FEEDBACK=0/off/false/no is an escape hatch to be removed after 2026-12-15): a plain-words correction saved with `remember` ("Actually, the Fjord database is now Postgres") that
 * names exactly one current fact (one sentence carries a correction cue and names its subject and attribute together, as
 * "the Fjord database" or "the database of Fjord") retires that stale fact, so
 * recall stops serving it; the new sentence is saved as the note it always was. Deterministic, no model call, one read of
 * the current facts of the scope. Reversible: restore_memory brings the retired fact back. Any doubt (no cue, no match, two
 * candidates) returns null and the save is unchanged.
 */
export function memoryFeedbackEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !/^(0|off|false|no)$/i.test((env.RENOR_MEMORY_FEEDBACK ?? '').trim());
}

export interface FeedbackMatch { eventId: string; subject: string; predicate: string; object: string }

const ARTICLES = new Set(['the', 'a', 'an']);
const LINKS = new Set(['of', 'for']);
/** The words of one sentence: case, accents and a possessive 's folded away, articles dropped. */
const words = (text: string): string[] => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]s\b/g, '')
  .split(/[^\p{L}\p{N}]+/u).filter(w => w && !ARTICLES.has(w));
const sentences = (text: string): string[] => text.split(/[.!?;]+(?:\s+|$)|\n+/).filter(s => s.trim() !== '');
const startsAt = (seq: string[], list: string[], i: number): boolean => seq.every((w, k) => list[i + k] === w);

/**
 * Whether one sentence names the fact as a single phrase: "the Fjord database", "Fjord's database" or "the database of
 * Fjord". Its words scattered over a note ("the user's standing rules" ... "cloud machines") are not the fact `user
 * rules_machines`: that loose match retired an approved standing rule on a note about something else (issue #2484).
 */
function namesFact(said: string[], subject: string[], predicate: string[]): boolean {
  const stems = said.map(stem);
  const keys = said.map(w => predicateKey(w));
  for (let i = 0; i < said.length; i++) {
    if (startsAt(subject, stems, i) && startsAt(predicate, keys, i + subject.length)) return true;
    if (startsAt(predicate, keys, i) && LINKS.has(said[i + predicate.length]) && startsAt(subject, stems, i + predicate.length + 1)) return true;
  }
  return false;
}

export function matchFeedbackFact(db: Database.Database, statement: string, scope?: string): FeedbackMatch | null {
  // Only a sentence that is itself a correction counts: a cue in one sentence and the fact's words in another is no correction of it.
  const corrections = sentences(statement).filter(readsAsCorrection).map(words);
  if (corrections.length === 0) return null;
  const spellings = scopeSpellings(normalizeScope(scope));
  const rows = db.prepare(
    `SELECT e.canonical_name AS subject, f.predicate AS predicate, COALESCE(f.object_text, '') AS object, f.event_id AS eventId
       FROM facts f JOIN entities e ON e.id = f.subject_entity_id
      WHERE f.valid_to IS NULL AND f.source_path = '_mcp_' AND f.event_id IS NOT NULL AND f.scope IN (${spellings.map(() => '?').join(',')})
      ORDER BY f.id DESC LIMIT 5000`,
  ).all(...spellings) as FeedbackMatch[];
  const hits = rows.filter(r => {
    const subject = subjectWords(r.subject);
    const predicate = r.predicate.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(w => predicateKey(w));
    return subject.length > 0 && predicate.length > 0 && corrections.some(said => namesFact(said, subject, predicate));
  });
  return hits.length === 1 ? hits[0] : null; // none, or ambiguous: never guess
}
