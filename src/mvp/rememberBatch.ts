/**
 * remember: several statements in one call (#2257).
 *
 * `statements` is an optional array (up to MAX_BATCH_STATEMENTS items) of the same per-save fields `remember` takes
 * (statement, subject, predicate, object, replaces); scope, source, timezone and cites on the call apply to every item, and a
 * call that also sends subject, predicate, object or replaces is refused, since one value would reach every item (#2517).
 * Each item is saved on its own, in order, and listed in `results` with its position (`item`), so one refused item (a secret, a bad
 * `replaces`) does not undo the others. A call without `statements` is handled exactly as before.
 *
 * `statement` stays a required property in the published schema, so a call that sends only `statements` is given the
 * placeholder below before validation (tools/finalize.ts); the handler ignores it.
 */
import * as z from 'zod';
import { statementSchema, omittedWhenBlank } from './tools/shared.js';

export const MAX_BATCH_STATEMENTS = 20;
export const BATCH_STATEMENT_PLACEHOLDER = '(batch)';

export function batchStatementsSchema() {
  return z.array(z.object({
    statement: statementSchema(),
    subject: omittedWhenBlank(z.string().optional()),
    predicate: omittedWhenBlank(z.string().optional()),
    object: omittedWhenBlank(z.string().optional()),
    replaces: omittedWhenBlank(z.string().max(1024).optional()),
  })).min(1).max(MAX_BATCH_STATEMENTS).optional();
}

/** The arguments to validate instead of `args`: a non-empty `statements` array without a `statement` gets the placeholder. Null leaves the call alone. */
export function fillBatchStatement(args: unknown): { args: Record<string, unknown> } | null {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
  const given = args as Record<string, unknown>;
  if (!Array.isArray(given.statements) || given.statements.length === 0) return null;
  if (given.statement !== undefined && given.statement !== null && given.statement !== '') return null;
  return { args: { ...given, statement: BATCH_STATEMENT_PLACEHOLDER } };
}
