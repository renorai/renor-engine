import type Database from '../db/sqlite';
import { normalizeScope, scopeSpellings } from '../mvp/scope.js';
import { readsAsCorrection } from '../mvp/inferReplaces.js';
import { predicateKey, subjectWords } from './autoCorrection.js';

/**
 * Memory feedback (default ON; RENOR_MEMORY_FEEDBACK=0/off/false/no is an escape hatch to be removed after 2026-12-15): a plain-words correction saved with `remember` ("Actually, the Fjord database is now Postgres") that
 * names exactly one current fact (its subject and its attribute both appear in the sentence) retires that stale fact, so
 * recall stops serving it; the new sentence is saved as the note it always was. Deterministic, no model call, one read of
 * the current facts of the scope. Reversible: restore_memory brings the retired fact back. Any doubt (no cue, no match, two
 * candidates) returns null and the save is unchanged.
 */
export function memoryFeedbackEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !/^(0|off|false|no)$/i.test((env.RENOR_MEMORY_FEEDBACK ?? '').trim());
}

export interface FeedbackMatch { eventId: string; subject: string; predicate: string; object: string }

const words = (text: string): Set<string> => new Set(text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));

export function matchFeedbackFact(db: Database.Database, statement: string, scope?: string): FeedbackMatch | null {
  if (!readsAsCorrection(statement)) return null;
  const spellings = scopeSpellings(normalizeScope(scope));
  const rows = db.prepare(
    `SELECT e.canonical_name AS subject, f.predicate AS predicate, COALESCE(f.object_text, '') AS object, f.event_id AS eventId
       FROM facts f JOIN entities e ON e.id = f.subject_entity_id
      WHERE f.valid_to IS NULL AND f.source_path = '_mcp_' AND f.event_id IS NOT NULL AND f.scope IN (${spellings.map(() => '?').join(',')})
      ORDER BY f.id DESC LIMIT 5000`,
  ).all(...spellings) as FeedbackMatch[];
  const said = words(statement);
  const saidStems = new Set([...said].map(w => predicateKey(w)));
  const hits = rows.filter(r => {
    const subject = subjectWords(r.subject);
    if (subject.length === 0 || !subject.every(w => said.has(w) || said.has(`${w}s`))) return false;
    const parts = r.predicate.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return parts.length > 0 && parts.every(w => saidStems.has(predicateKey(w)));
  });
  return hits.length === 1 ? hits[0] : null; // none, or ambiguous: never guess
}
