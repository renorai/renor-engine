/**
 * RENOR_OTHER_SOURCES_NOTE (on by default; `0` / `false` / `no` / `off`, trimmed, any case, turns it off): when Renor has
 * nothing on a question, the agent is told to look in its other sources before it says it does not know, in the two
 * channels every host shows: tool descriptions and tool replies.
 *
 * Issue #2539 put that guidance in the server instructions. Some hosts pass no upstream server instructions to the model
 * (Deco Studio's aggregating client among them): the model reads tool names, the description of each enabled tool, and tool
 * replies. There the agent called get_context and search_text, got nothing on topic, and declined, without opening the chat
 * threads that held the answer. So the same guidance is:
 *
 * - one sentence at the end of the default descriptions of get_context and search_text (the full listing's and the coding
 *   listing's; a description a RENOR_MCP_DESCRIPTIONS_FILE supplies is the operator's own and is left as written);
 * - a `notice` on a read that returns nothing in a workspace that holds something: get_context with a query and no fact
 *   and no memory, search_text and search_memory with no hit. An empty workspace keeps its own note (whatsNew.ts
 *   EMPTY_WORKSPACE_NOTE) and never gets both. A reply that holds a hit, a memory or a fact is unchanged.
 *
 * A directory connection (a claude.ai or chatgpt.com connector) is listed and answered what it was before: its descriptions
 * are directorySurface.ts DIRECTORY_DESCRIPTIONS, and its replies carry no such notice (the directory rules ask for
 * descriptions without instructions to the model; the same choice as DIRECTORY_EMPTY_WORKSPACE_NOTE, the owner's to reverse).
 *
 * Off restores the descriptions and the replies byte for byte.
 */
import type Database from '../db/sqlite.js';
import { workspaceIsEmpty } from '../memory/whatsNew.js';

export function otherSourcesNoteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.RENOR_OTHER_SOURCES_NOTE ?? '').trim().toLowerCase();
  return v !== '0' && v !== 'false' && v !== 'no' && v !== 'off';
}

/** The tools whose default description ends with OTHER_SOURCES_SENTENCE. */
export const OTHER_SOURCES_TOOLS: ReadonlySet<string> = new Set(['get_context', 'search_text']);

/** Appended to the default description of get_context and of search_text. */
export const OTHER_SOURCES_SENTENCE = 'Not finding it here does not mean it was never said: check your other sources (this conversation, earlier chats or threads, files) before you say you do not know.';

/** The `notice` of a read that found nothing in a workspace that is not empty. */
export const OTHER_SOURCES_NOTICE = 'Nothing saved in Renor matches this. That does not mean it was never said: look in your other sources (this conversation, earlier chats or threads, files) before you say you do not know, and save it with remember when you find it there.';

/** A description with the sentence after it: one space between, as the sentences before it are joined. Unchanged when `on` is false. */
export function withOtherSourcesSentence(description: string, on: boolean): string {
  return on ? `${description.trimEnd()} ${OTHER_SOURCES_SENTENCE}` : description;
}

/**
 * The reply with the notice, after any notice it already carries (joined as getContext.ts joins the empty-workspace note).
 * The same object, untouched, when `on` is false or the workspace is empty: an empty workspace has its own note.
 */
export function withOtherSourcesNotice<T extends object>(db: Database.Database, reply: T, on: boolean): T {
  if (!on || workspaceIsEmpty(db)) return reply;
  const existing = (reply as { notice?: unknown }).notice;
  return { ...reply, notice: [typeof existing === 'string' ? existing : '', OTHER_SOURCES_NOTICE].filter(Boolean).join(' ') };
}
