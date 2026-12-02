import { emitTelemetry } from './telemetry.js';

/**
 * The ledger nudge (#2424, on by default): a remember save that reads like a send or message-ID ledger row gets one advisory
 * line in its receipt. The save always lands; the line says where bulk send rows and message IDs belong and lets the agent
 * carry on when Renor really is that ledger. RENOR_LEDGER_NUDGE=off (or `0`, `false`, `no`) restores the previous receipt byte
 * for byte and counts nothing.
 *
 * The miss it answers (#2415 R4): an agent copied day-1/day-2 outreach send audits into Renor while the canonical SENT ledgers
 * lived in the vault. Renor keeps the why (decisions, routing, people, blockers, confirmations); a board or vault note keeps
 * the rows. A single plain confirmation ("Dana replied yes") is not a ledger row and is never nudged.
 *
 * A row is ledger-shaped when it carries a message id next to a send or an address, or when it lists send rows in bulk.
 * Bar (tests/mvp/ledger-nudge.test.ts): at least 9 of 10 fixture ledger rows nudged, at most 1 of 10 decisions.
 *
 * Telemetry is the outcome only, journal counters `ledger_nudge_shown` and `ledger_nudge_overridden` (telemetry.ts): never
 * the statement, its length or its writer. Overridden means the same connection saved another ledger-shaped row within
 * LEDGER_NUDGE_WINDOW_MS of being nudged; it is counted once per nudge, and that connection is not nudged again until the
 * window passes without a ledger-shaped save. Before the classifier is tightened, a manual monthly audit of 50 shown events
 * must find at least 90% of them were real ledger rows.
 */

export function ledgerNudgeEnabled(): boolean {
  return !['off', '0', 'false', 'no'].includes((process.env.RENOR_LEDGER_NUDGE ?? '').trim().toLowerCase());
}

export const LEDGER_NUDGE = 'Saved. This reads like a send or message-ID ledger row. Renor is for the why: keep decisions, routing, '
  + 'people, blockers and confirmations here, and keep bulk send rows and message IDs in the vault note or board that is '
  + 'their canonical ledger. If Renor is that ledger, carry on: this connection is not told again while it keeps saving rows.';

export const LEDGER_NUDGE_WINDOW_MS = 30 * 60_000;

/** The status ledger's own predicates (statusLedger.ts): there the owner made Renor the canonical sent/submitted record. */
const STATUS_LEDGER_PREDICATES = new Set(['outreach_status', 'application_status']);

// A message id: an RFC 5322 Message-ID, a labelled id with a value, a provider's msg_ token, a UUID or a 16-hex Gmail id.
// "message IDs" in prose (a rule about them) carries no value, and a labelled value needs a digit, so prose matches none of these.
const MESSAGE_IDS = [
  /<[^<>\s@]+@[^<>\s@]+>/,
  /\b(?:message|msg|thread|conversation)[\s_-]?id\b\s*[:=#]?\s*<?(?=[\w.@+=/-]*\d)[A-Za-z0-9][\w.@+=/-]{5,}/i,
  /\bmsg_[A-Za-z0-9]{6,}\b/,
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
  /\b[0-9a-f]{16}\b/,
];
const SEND = /\b(?:sent|sends?|resent|delivered|bounced|queued|emailed|messaged|dm'?d)\b/i;
// An address starts where a run of its characters starts (the lookbehind), so a long run with no @ is read once, not once per character.
const ADDRESS = /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const HAS_ADDRESS = /(?<![\w.+-])[\w.+-]+@[\w-]+\.[\w-]/;
const BULK_ROWS = 3;

/** True when `statement` reads like a send or message-ID ledger row (or a bulk list of them), not a decision or confirmation. */
export function looksLikeSendLedger(statement: string): boolean {
  const hasId = MESSAGE_IDS.some(pattern => pattern.test(statement));
  const addresses = new Set((statement.match(ADDRESS) ?? []).map(a => a.toLowerCase()));
  const hasSend = SEND.test(statement);
  if (hasId && (hasSend || addresses.size > 0)) return true;
  if (!hasSend) return false;
  // Bulk: a send over many addresses, on one line or one row each (a contact list with no send in it is not a ledger).
  const rows = statement.split('\n').filter(line => HAS_ADDRESS.test(line) || MESSAGE_IDS.some(pattern => pattern.test(line)));
  return addresses.size >= BULK_ROWS || rows.length >= BULK_ROWS;
}

/** One save as the nudge reads it: a fact under the status ledger's predicates is Renor's own ledger and never nudged. */
export function saveLooksLikeSendLedger(save: { statement: string; predicate?: string }): boolean {
  if (save.predicate !== undefined && STATUS_LEDGER_PREDICATES.has(save.predicate.trim().toLowerCase())) return false;
  return looksLikeSendLedger(save.statement);
}

const MAX_TRACKED_WRITERS = 1000;

/** When each connection was last nudged, and whether it has saved another row since. Process-wide: a hosted process is one workspace. */
export class LedgerNudges {
  private readonly nudged = new Map<string, { at: number; overridden: boolean }>();

  /** The receipt's nudge for a save by `writer`, or undefined; counts the outcome. Call only after the save landed. */
  check(writer: string, ledgerShaped: boolean, now = Date.now()): string | undefined {
    if (!ledgerShaped || !ledgerNudgeEnabled()) return undefined;
    const last = this.nudged.get(writer);
    if (last !== undefined && now - last.at < LEDGER_NUDGE_WINDOW_MS) {
      if (!last.overridden) emitTelemetry({ event: 'ledger_nudge_overridden' });
      this.nudged.delete(writer);
      this.nudged.set(writer, { at: now, overridden: true });
      return undefined;
    }
    this.nudged.delete(writer);
    this.nudged.set(writer, { at: now, overridden: false });
    if (this.nudged.size > MAX_TRACKED_WRITERS) this.nudged.delete(this.nudged.keys().next().value!);
    emitTelemetry({ event: 'ledger_nudge_shown' });
    return LEDGER_NUDGE;
  }
}

export const ledgerNudges = new LedgerNudges();
