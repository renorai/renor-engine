import { saveMomentTool } from '../saveMoment.js';
import { MAX_STATEMENT_LENGTH } from '../../memory/limits.js';
import * as z from 'zod';
import { refusal, refusalReason } from '../../toolRefusal.js';
import { assertReplaceable } from '../../memorymap/replacements.js';
import { normalizeScope } from '../scope.js';
import { autoCorrectionEnabled, detectCorrection } from '../../memory/autoCorrection.js';
import { memoryFeedbackEnabled, matchFeedbackFact } from '../../memory/feedbackCorrection.js';
import { remember, retireFact, resolveLedgerPath, scopeFilterFor } from '../../memory/lifecycle.js';
import { engineIndexChanged, engineRememberNote } from '../engine.js';
import { possibleDuplicates } from '../../memory/factConflicts.js';
import { blankStatementFilled, statementSchema, omittedWhenBlank, TIMEZONE_ARG, CITES_ARG, REPLACES_ARG, SCOPE_ARG, SOURCE_ARG_DESCRIPTION, OUT_INDEX_PASS, OUT_CREATED_FACT, OUT_CLOSED_FACT, OUT_DUPLICATES, OUT_REPLACEMENT, sourceOf, agentOf, callOrigin, unfinishedPass, indexSavedNote, oneLineHint, toolError } from './shared.js';
import { BATCH_STATEMENT_PLACEHOLDER, MAX_BATCH_STATEMENTS, batchStatementsSchema } from '../rememberBatch.js';
import { singleSaveEnabled } from '../contextProfile.js';
import { layeredScopeEnabled, recordSaveOrigin } from '../layeredScope.js';
import { ledgerNudges, saveLooksLikeSendLedger } from '../ledgerNudge.js';
import type { ToolContext } from './setup.js';

type SaveArgs = {
  statement: string; subject?: string; predicate?: string; object?: string; source?: string; scope?: string;
  timezone?: string; cites?: string[]; replaces?: string; statements?: unknown;
};

const RECEIPT_ECHO_CHARS = 80;
/** The off switch: RENOR_FULL_SAVE_RECEIPT=1 (or on, true, yes) echoes the whole statement in the receipt, as before. */
export const FULL_SAVE_RECEIPT_FLAG = 'RENOR_FULL_SAVE_RECEIPT';

/**
 * What a save receipt says about the statement. A statement of 80 characters or fewer, or the flag set, is echoed unchanged
 * (today's reply byte for byte). A longer one is cut to its first 80 characters plus an ellipsis, with its full length and a
 * plain note that the whole text was stored; the stored text and read_memory are untouched.
 */
export function echoedStatement(statement: string, env: NodeJS.ProcessEnv = process.env): { statement: string; statementChars?: number; statementStored?: string } {
  if (/^(1|true|yes|on)$/i.test((env[FULL_SAVE_RECEIPT_FLAG] ?? '').trim())) return { statement };
  const chars = Array.from(statement);
  if (chars.length <= RECEIPT_ECHO_CHARS) return { statement };
  return {
    statement: `${chars.slice(0, RECEIPT_ECHO_CHARS).join('')}…`,
    statementChars: chars.length,
    statementStored: 'Stored whole, word for word; read_memory with the receipt id returns all of it.',
  };
}

/** Registers remember: save one statement (or a subject, predicate, object) to memory. */
export function registerRememberTool(ctx: ToolContext): void {
  const { db, config, engine, digests, usefulness, dreamer, jsonResult, readerOf, saveMoment, statusLedger, server, recordNoteSave, mapContext, replacementReceipt, inferReplacesFor } = ctx;
  server.registerTool('remember', {
    title: 'Remember something naturally',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    description: saveMomentTool(saveMoment, statusLedger !== '') + 'Save something to memory: pass `statement`, in plain words, and nothing else. Do not save passwords, API keys or tokens. Example: remember({"statement": "We moved the Fjord database to SQLite because it needs no server."}). It is stored whole and indexed at once, so get_context finds it right away; the receipt\'s id is what read_memory and retire_memory take. `scope` ("project:<slug>") keeps it with one project. '
      + 'Only for a value that stays current until it changes (a city, a project\'s database, a deadline, a preference), also pass subject, predicate and object together: "subject": "Fjord", "predicate": "database", "object": "SQLite". Saving the same subject, predicate and scope again replaces the value: the old one leaves current reads and stays in history. A save by a different agent than the one that saved the current value is shown in reads as a CONFLICT line until that agent saves it again' + (singleSaveEnabled() ? '' : ' (see save_memory)') + '. Spell them the same every time. Decisions, events and notes need none of the three: leave them out, never guess them. '
      + `The same statement for the same fact again changes nothing. A statement over ${MAX_STATEMENT_LENGTH} characters is refused, never cut, in either form. Saved on its own as a note, one that is not valid Unicode or holds a control character (U+0000 to U+001F except tab, newline and carriage return, or U+007F) is refused and nothing is written; with subject, predicate and object it is saved as a fact with its control characters escaped in the ledger, and only those three fields refuse them. A fact receipt may list possibleDuplicates (the same predicate under a name one word longer or shorter, or in another scope): nothing is merged; to correct one, save again with its subject and scope. A save is compared within the scope it names.`
      + ' To correct one specific earlier note or log entry (not a fact), also pass `replaces`, its id (from memory_map with a query, or an earlier save\'s receipt): that memory is then marked replaced, with a pointer to this save, in every recall, and this save is listed before it. Nothing is deleted; retire_memory on this save undoes it, and the receipt says `replaced` (or `replacesIgnored` when linking would make a loop, as when the save is the same line as the memory it replaces). '
      + 'Sent with subject, predicate and object as well, replaces naming a note or entry makes the save that plain-words correction (`factFieldsIgnored`), and replaces naming a fact is dropped while the fact is saved (`replacesIgnored`). '
      + `Many: \`statements\` (max ${MAX_BATCH_STATEMENTS}) instead of \`statement\`; each saves alone, one refusal spares the rest.`,
    inputSchema: {
      statement: statementSchema().describe('The thing to remember, in plain words.'),
      subject: omittedWhenBlank(z.string().optional()).describe('With predicate and object: who or what the value is about, e.g. "Fjord".'),
      predicate: omittedWhenBlank(z.string().optional()).describe('With subject and object: the attribute, snake_case, spelled the same every time, e.g. "database".'),
      object: omittedWhenBlank(z.string().optional()).describe('With subject and predicate: the current value, on one line, e.g. "SQLite".'),
      source: omittedWhenBlank(z.string().optional()).describe(SOURCE_ARG_DESCRIPTION),
      scope: SCOPE_ARG,
      timezone: TIMEZONE_ARG,
      cites: CITES_ARG,
      replaces: REPLACES_ARG,
      statements: batchStatementsSchema(),
    },
    outputSchema: z.looseObject({
      ok: z.boolean(),
      mode: z.enum(['fact', 'note', 'batch']),
      statement: z.string(),
      action: z.enum(['store', 'supersede', 'nochange']).optional(),
      eventId: z.string().optional(),
      subject: z.string().optional(),
      predicate: z.string().optional(),
      closed: OUT_CLOSED_FACT,
      alsoClosed: OUT_CLOSED_FACT,
      created: OUT_CREATED_FACT,
      scope: z.string().optional(),
      possibleDuplicates: OUT_DUPLICATES,
      possibleDuplicatesTotal: z.number().optional(),
      file: z.string().optional(),
      id: z.string().optional(),
      replaced: OUT_REPLACEMENT,
      replacesIgnored: z.string().optional(),
      indexed: z.boolean().optional(),
      index: OUT_INDEX_PASS,
      warning: z.string().optional(),
      detail: z.string().optional(),
    }),
  }, async (args, extra) => {
    const saveOne = async (args: SaveArgs, extra: Parameters<typeof sourceOf>[1]): Promise<Record<string, unknown>> => {
      const structured = [args.subject, args.predicate, args.object];
      const present = structured.filter(v => typeof v === 'string' && v.trim().length > 0).length;
      // A blank statement with a full subject/predicate/object (what a small model sends when it fills only the fact fields) is
      // filled from them, so the save lands on the first try; RENOR_BLANK_STATEMENT=off restores the refusal.
      if (blankStatementFilled() && args.statement === '' && present === 3) {
        // Cut to the limit without splitting a surrogate pair: a cut that would keep only the first half of an astral character
        // (an emoji) drops that half, so a lone surrogate is never stored (#2524).
        const filled = `${args.subject} ${args.predicate}: ${args.object}`;
        let cut = filled.slice(0, MAX_STATEMENT_LENGTH);
        if (filled.length > MAX_STATEMENT_LENGTH && /[\uD800-\uDBFF]$/.test(cut) && /^[\uDC00-\uDFFF]/.test(filled.slice(MAX_STATEMENT_LENGTH))) cut = cut.slice(0, -1);
        args.statement = cut;
      }
      if (args.statement === '') {
        throw refusal('invalid_argument', 'remember needs `statement`: the thing to remember, in plain words (or subject, predicate and object together)');
      }
      if (present !== 0 && present !== 3) {
        throw refusal('invalid_argument', 'remember requires subject, predicate, and object together, or none of them: to save plain words pass only statement');
      }

      // A client may send a value's subject, predicate and object together with replaces. One of the two is kept rather than the
      // call refused, so the save lands on the first try: replaces naming a fact is dropped (a fact is corrected by saving it
      // again, which this save does), and replaces naming a note or log entry wins (the save becomes a plain-words correction
      // of it, which is the only way that note is marked replaced). The receipt says which.
      let replaces = args.replaces;
      let asFact = present === 3;
      let adjusted: Record<string, string> = {};
      if (replaces !== undefined && asFact) {
        if (replaces.startsWith('fact:')) {
          replaces = undefined;
          adjusted = { replacesIgnored: 'replaces named a fact: a fact is corrected by saving it again with the same subject, predicate and scope, which this save did' };
        } else {
          asFact = false;
          adjusted = { factFieldsIgnored: 'replaces named a note or log entry, so this save is a plain-words correction of it; subject, predicate and object were not saved as a fact' };
        }
      }
      if (replaces !== undefined) {
        try {
          await assertReplaceable(mapContext(), replaces, normalizeScope(args.scope));
        } catch (err) {
          // An id that names no memory (an invented one) must not cost the agent a retry: the save lands and says the id was ignored.
          if (refusalReason(err) !== 'memory_not_found') throw err;
          replaces = undefined;
          asFact = present === 3;
          adjusted = { replacesIgnored: 'replaces named a memory id that does not exist (or was retired), so no link was made; this save was stored on its own' };
        }
      }

      if (asFact) {
        const correction = autoCorrectionEnabled()
          ? detectCorrection(db, { subject: args.subject!, predicate: args.predicate!, object: args.object!, scope: args.scope, statement: args.statement })
          : null;
        const receipt = await remember(db, config.memoryDir, config.ledgerRelPath, {
          subject: correction?.subject ?? args.subject!,
          predicate: correction?.predicate ?? args.predicate!,
          object: args.object!,
          source: sourceOf(args.source, extra, config),
          writer: agentOf(extra, config),
          scope: args.scope,
          statement: args.statement,
        });
        usefulness.cited(args.cites);
        if (receipt.action !== 'nochange') usefulness.updated(receipt.subject, receipt.predicate);
        // RENOR_LAYERED_SCOPE: where this was said and whether it is about the user or a project (metadata, nothing moves).
        if (layeredScopeEnabled() && receipt.action !== 'nochange' && receipt.eventId) {
          recordSaveOrigin(db, { eventId: receipt.eventId, text: args.statement, subject: receipt.subject, origin: callOrigin(extra, config), explicitScope: args.scope });
        }
        // The ledger holds the user's own words now, so index it: recall by
        // their phrasing (semantic or keyword) then reaches the fact. The fact
        // is already durable, so a failed refresh must not fail the receipt; the
        // receipt says it failed, and why.
        // Only the ledger, which this save appended to, is checked: its new event is what changed, so a save costs the
        // same however many events and notes the workspace holds. The vault is walked only once every
        // FULL_VAULT_CHECK_MS (see engineIndexChanged).
        let refresh: Record<string, unknown> = {};
        if (receipt.action !== 'nochange') {
          dreamer?.noteFactSave();
          try {
            const pass = await engineIndexChanged(db, config, engine, undefined, {
              interactive: true,
              touched: [resolveLedgerPath(config.memoryDir, config.ledgerRelPath)],
            });
            if (pass.errors > 0) refresh = unfinishedPass(pass);
            else if (pass.tooLarge) refresh = { warning: 'memory-saved-but-not-indexed', detail: `${pass.tooLarge.join(', ')} is over the 8 MiB note size limit, so it is saved but no longer searchable. Split it or move it out of the memory folder.` };
          } catch {
            refresh = { warning: 'memory-saved-but-index-refresh-failed' };
          }
        }
        // Other current facts that may be this one under another name or scope (memory/factConflicts.ts). Advisory:
        // the fact is saved whatever this read does, so its failure leaves the hint out instead of failing the save.
        let duplicates: ReturnType<typeof possibleDuplicates> = { values: [], total: 0 };
        try {
          duplicates = possibleDuplicates(db, receipt, receipt.created?.factId ?? null, scopeFilterFor(args.scope), readerOf(extra));
        } catch { /* no hint */ }
        return ({
          ok: receipt.ok,
          mode: 'fact',
          ...echoedStatement(args.statement),
          action: receipt.action,
          eventId: receipt.eventId,
          subject: receipt.subject,
          predicate: receipt.predicate,
          closed: receipt.closed,
          ...(receipt.alsoClosed ? { alsoClosed: receipt.alsoClosed } : {}),
          created: receipt.created,
          scope: normalizeScope(args.scope),
          ...(duplicates.values.length > 0 ? { possibleDuplicates: duplicates.values } : {}),
          ...(duplicates.total > duplicates.values.length ? { possibleDuplicatesTotal: duplicates.total } : {}),
          ...(correction && receipt.action !== 'nochange' ? { autoCorrected: { replaced: correction.replaced, reason: correction.reason } } : {}),
          ...adjusted,
          ...refresh,
        });
      }

      const source = sourceOf(args.source, extra, config);
      const inference = replaces === undefined ? await inferReplacesFor(args.statement, args.scope, source ?? 'mcp:remember') : {};
      const inferred = inference.id;
      const note = await engineRememberNote(config, args.statement, undefined, source ?? 'mcp:remember', args.scope, args.timezone);
      recordNoteSave(note.file, args.statement, source, note.scope);
      if (layeredScopeEnabled() && note.id) {
        recordSaveOrigin(db, { noteId: note.id, notePath: note.file, text: args.statement, origin: callOrigin(extra, config), explicitScope: args.scope });
      }
      usefulness.cited(args.cites);
      // Memory feedback (default on; RENOR_MEMORY_FEEDBACK=0 is the escape hatch): a correction that names one current fact retires that fact (memory/feedbackCorrection.ts).
      // It runs whether or not the save was also linked to an earlier note (inferred replaces): that link marks a note, this retires the structured fact, and gating on the link left 24 of 30 stale facts served.
      let factRetired: Record<string, unknown> = {};
      if (memoryFeedbackEnabled() && args.replaces === undefined) {
        try {
          const hit = matchFeedbackFact(db, args.statement, args.scope);
          if (hit) {
            await retireFact(db, config.memoryDir, config.ledgerRelPath, `fact:${hit.eventId}`, source ?? 'mcp:remember');
            factRetired = { factRetired: { id: `fact:${hit.eventId}`, subject: hit.subject, predicate: hit.predicate, object: hit.object } };
            // A value saved twice in other words is two saves; retiring the newest reopens the older one (reviveIdenticalPredecessor).
            // A correction is about the value, so retire each reopened save of that same value too (each is its own retire event). Bounded.
            const alsoRetired: string[] = [];
            for (let i = 0; i < 20; i++) {
              const again = matchFeedbackFact(db, args.statement, args.scope);
              if (!again || again.subject !== hit.subject || again.predicate !== hit.predicate || again.object !== hit.object) break;
              await retireFact(db, config.memoryDir, config.ledgerRelPath, `fact:${again.eventId}`, source ?? 'mcp:remember');
              alsoRetired.push(`fact:${again.eventId}`);
            }
            if (alsoRetired.length > 0) (factRetired.factRetired as Record<string, unknown>).alsoRetired = alsoRetired;
          }
        } catch { /* advisory: the note is saved either way */ }
      }
      const replaced = (replaces ?? inferred) !== undefined && note.id
        // The source the entry was written with (the default of this write, when none), so the link names the same one.
        ? await replacementReceipt((replaces ?? inferred)!, note.id, source ?? 'mcp:remember', inferred !== undefined)
        : {};
      return ({
        ok: true,
        mode: 'note',
        ...echoedStatement(args.statement),
        file: note.file,
        scope: note.scope,
        ...(note.id ? { id: note.id } : {}),
        ...adjusted,
        ...replaced,
        ...factRetired,
        ...(inference.possibly && inferred === undefined ? { possiblyReplaces: inference.possibly } : {}),
        ...(await indexSavedNote(db, config, engine, digests, note.file)),
      });
    };
    // The ledger nudge (ledgerNudge.ts): one advisory line on a receipt whose save reads like a send or message-ID ledger row,
    // asked only after the save landed, so it never blocks or changes one.
    const ledgerNudge = (saves: { statement: string; predicate?: string }[]): Record<string, string> => {
      const nudge = ledgerNudges.check(agentOf(extra, config), saves.some(saveLooksLikeSendLedger));
      return nudge ? { ledgerNudge: nudge } : {};
    };
    try {
      if (args.statements === undefined) {
        const receipt = await saveOne(args, extra);
        return jsonResult({ ...receipt, ...ledgerNudge([args]) });
      }
      if (args.statement !== BATCH_STATEMENT_PLACEHOLDER) {
        throw refusal('invalid_argument', 'remember takes `statement` or `statements`, not both');
      }
      // Only scope, source, timezone and cites apply to every item; a per-save field on the call would reach all of them (#2517).
      const perItem = (['subject', 'predicate', 'object', 'replaces'] as const).filter(field => args[field] !== undefined);
      if (perItem.length > 0) {
        throw refusal('invalid_argument', `remember with \`statements\` takes ${perItem.map(f => `\`${f}\``).join(', ')} on each item, not on the call`);
      }
      const { scope, source, timezone, cites } = args;
      // Each item is saved on its own, in order, so a later item sees an earlier one (a duplicate is a no change); the secret guard
      // and every other refusal run inside saveOne, so an item that is refused is named by its `item` position and the rest still save.
      const results: Record<string, unknown>[] = [];
      for (const [index, item] of args.statements.entries()) {
        try {
          const one = await saveOne({ ...item, scope, source, timezone, cites }, extra);
          results.push({ item: index, ...one });
        } catch (err) {
          const failed = toolError(oneLineHint(err));
          const first = failed.content[0];
          results.push({ item: index, ok: false, error: first?.type === 'text' ? first.text.replace(/^Error: /, '') : 'refused' });
        }
      }
      const saved = results.filter(r => r.ok !== false).length;
      const landed = args.statements.filter((_, index) => results[index].ok !== false);
      return jsonResult({ ok: saved === results.length, mode: 'batch', statement: `${results.length} statements`, saved, refused: results.length - saved, results, ...ledgerNudge(landed) });
    } catch (err) {
      return toolError(oneLineHint(err));
    }
  });
}
