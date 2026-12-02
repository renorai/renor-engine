import crypto from 'node:crypto';
import fs from 'node:fs';

export interface CaptureDiagnostics {
  upstream?: string;
  failure?: string;
  stop_reason?: string | null;
  parsed?: boolean;
  output_tokens?: number | null;
  text_blocks?: number;
  thinking_blocks?: number;
  observation_candidates?: number;
  rule_candidates?: number;
  observations?: number;
  rules?: number;
  /** Items past the caps (5 observations, 3 rules) that were dropped from an otherwise valid reply. Set only when some were cut. */
  observations_cut?: number;
  rules_cut?: number;
  /** The route's one second try after invalid_json or truncated_output: the first failure, and how the second try went. */
  retry_of?: string;
  retry?: 'recovered' | 'failed' | 'not_admitted';
  retry_failure?: string;
}

export const CAPTURE_MODEL_DEFAULT = 'claude-haiku-5-5';
/** Verify against the provider price page before changing models. USD per million tokens. */
export const ANTHROPIC_CAPTURE_PRICE_PER_MILLION: Readonly<Record<string, { input: number; output: number }>> = {
  // Anthropic list price for Claude Haiku 5.5, prompts up to 100,000 tokens (the price page; LEDGER.md agrees).
  'claude-haiku-5-5': { input: 0.10, output: 0.50 },
};
/**
 * Prompt-cache prices as multiples of the input price: a 5-minute cache write costs 1.25x, a cache read 0.1x. Verify against
 * the provider price page together with the table above. The reservation prices every input byte at the write multiplier,
 * the most a cached prefix can cost.
 */
export const CAPTURE_CACHE_WRITE_MULTIPLIER = 1.25;
export const CAPTURE_CACHE_READ_MULTIPLIER = 0.1;
export const CAPTURE_MAX_OUTPUT_TOKENS = 4096;
/** Default caps in US dollars. Per call: a single request above it is refused before it is made. Per day: the tenant's total. */
export const CAPTURE_MAX_USD_CALL_DEFAULT = 0.05;
export const CAPTURE_MAX_USD_DAY_DEFAULT = 0.5;
/** Bytes allowed for the request wrapper around the messages (the JSON envelope, the model fields). */
const REQUEST_OVERHEAD_BYTES = 256;

export const CAPTURE_SYSTEM_PROMPT = `You read a few turns between a user and an AI agent. Return ONLY JSON {"observations":[{"date":"YYYY-MM-DD","text":"...","kind":"decision|preference|fact|status|correction"}],"rules":[{"topic":"2-4 lowercase words","text":"..."}]}. At most 5 observations and 3 rules; each text is under 280 characters, in plain words, third person ("The user decided ..."). Convert relative dates to absolute using the date given. Keep only what would still matter next week. Return empty arrays when there is nothing durable. Never include secrets, code, tool output, the agent's own progress, or opinions of the agent. A rule is only a lasting instruction the user stated about how work should be done.`;

/** Added to the prompt only when RENOR_CAPTURE_PREFERENCE_LANE=1: preferences get their own observations (research lever, default off). */
export const CAPTURE_PREFERENCE_LANE_ADDENDUM = ` Preference lane: whenever the user states a personal preference, taste, habit or choice between options (even in passing), return it as its own observation with kind "preference", naming the thing it is about, and do not merge it into another observation.`;

/** The system prompt a capture call uses. With the lane flag off this is exactly CAPTURE_SYSTEM_PROMPT, byte for byte. */
export function captureSystemPrompt(env: NodeJS.ProcessEnv = process.env): string {
  return env.RENOR_CAPTURE_PREFERENCE_LANE === '1' ? CAPTURE_SYSTEM_PROMPT + CAPTURE_PREFERENCE_LANE_ADDENDUM : CAPTURE_SYSTEM_PROMPT;
}

export type CaptureObservation = { date: string; text: string; kind: 'decision' | 'preference' | 'fact' | 'status' | 'correction' };
export type CaptureRule = { topic: string; text: string };
/** `inTokens`, `outTokens` and `usd` are null when the provider's usage is missing or not a number: the cost is then unknown. */
export type CaptureResult = {
  observations: CaptureObservation[]; rules: CaptureRule[];
  inTokens: number | null; outTokens: number | null; cacheWriteTokens: number | null; cacheReadTokens: number | null; usd: number | null;
};
export type CapturePrice = { input: number; output: number };
/** `ownHwUrl` is set only by RENOR_CAPTURE_OWN_HW_URL (research lever, default off): the capture call then goes to that endpoint. */
export interface CaptureConfig { model: string; key: string; maxUsdCall: number; maxUsdDay: number; ownHwUrl?: string }

/**
 * RENOR_CAPTURE_OWN_HW_URL (research lever, default off): an OpenAI-compatible chat-completions URL served on our own hardware
 * (an open-weight 7-14B instruct model). Unset, empty or not an http(s) URL returns null and capture behaves exactly as before.
 */
export function ownHwCaptureUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = (env.RENOR_CAPTURE_OWN_HW_URL ?? '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch { return null; }
}

/** The price a capture call is billed at: zero marginal dollars on our own hardware, else the provider table (undefined = unpriced). */
export function capturePrice(config: Pick<CaptureConfig, 'model' | 'ownHwUrl'>): CapturePrice | undefined {
  return config.ownHwUrl ? { input: 0, output: 0 } : ANTHROPIC_CAPTURE_PRICE_PER_MILLION[config.model];
}

function realDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export const CAPTURE_MAX_OBSERVATIONS = 5;
export const CAPTURE_MAX_RULES = 3;

/**
 * The one JSON object in a reply: the bare reply, else the body of a code fence (```json ... ```), else the text from the
 * first `{` to the last `}` (a sentence before or after the object). Null when none of these parses to a JSON object.
 */
function replyObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const candidates = [trimmed];
  const fence = /```[a-zA-Z]*[ \t]*\r?\n?([\s\S]*?)```/.exec(trimmed);
  if (fence) candidates.push(fence[1].trim());
  const open = trimmed.indexOf('{');
  const close = trimmed.lastIndexOf('}');
  if (open >= 0 && close > open) candidates.push(trimmed.slice(open, close + 1));
  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch { /* try the next reading */ }
  }
  return null;
}

export function parseCaptureReply(
  text: string,
  diagnostics?: Pick<CaptureDiagnostics, 'observation_candidates' | 'rule_candidates' | 'observations_cut' | 'rules_cut'>,
  defaultDate?: string,
): Pick<CaptureResult, 'observations' | 'rules'> | null {
  const v = replyObject(text);
  if (!v) return null;
  if (!Array.isArray(v.observations) || !Array.isArray(v.rules)) return null;
  // Over the caps keeps the first items (the caps stay); the diagnostics say how many were cut.
  const observationsCut = Math.max(0, v.observations.length - CAPTURE_MAX_OBSERVATIONS);
  const rulesCut = Math.max(0, v.rules.length - CAPTURE_MAX_RULES);
  if (diagnostics) {
    diagnostics.observation_candidates = v.observations.length;
    diagnostics.rule_candidates = v.rules.length;
    if (observationsCut > 0) diagnostics.observations_cut = observationsCut;
    if (rulesCut > 0) diagnostics.rules_cut = rulesCut;
  }
  const kinds = new Set(['decision', 'preference', 'fact', 'status', 'correction']);
  const observations = v.observations.slice(0, CAPTURE_MAX_OBSERVATIONS).filter((x): x is CaptureObservation => {
    if (!x || typeof x !== 'object') return false;
    const o = x as Record<string, unknown>;
    // A missing, null or empty date means the day of the request; a present but malformed date is still rejected.
    if (defaultDate !== undefined && (o.date === undefined || o.date === null || o.date === '')) o.date = defaultDate;
    return realDate(o.date) && typeof o.text === 'string' && o.text.length > 0 && o.text.length < 280 && kinds.has(String(o.kind));
  });
  const rules = v.rules.slice(0, CAPTURE_MAX_RULES).filter((x): x is CaptureRule => {
    if (!x || typeof x !== 'object') return false;
    const r = x as Record<string, unknown>;
    return typeof r.text === 'string' && r.text.length > 0 && r.text.length < 280
      && typeof r.topic === 'string' && /^[a-z]+(?: [a-z]+){1,3}$/.test(r.topic);
  });
  return { observations, rules };
}

/** RENOR_CAPTURE_SERVER=0|off|false: the one switch that restores the earlier rule (capture only after an explicit opt-in). */
export function captureServerSwitchOff(env: NodeJS.ProcessEnv = process.env): boolean {
  return ['0', 'off', 'false'].includes((env.RENOR_CAPTURE_SERVER ?? '').trim().toLowerCase());
}

/** The provider capture sends turns to, for docs and memory_status. */
export function captureProvider(env: NodeJS.ProcessEnv = process.env): string {
  return ownHwCaptureUrl(env) ? 'own hardware' : 'Anthropic';
}

/**
 * The workspace's capture settings, or null (capture off). On when MVP_INSTANCE_ID is set and RENOR_CAPTURE_KEY_FILE names a readable key,
 * unless RENOR_CAPTURE_SERVER=0|off|false, which restores the earlier rule: the slug in RENOR_CAPTURE_SERVER_OPTIN must equal MVP_INSTANCE_ID.
 * An opt-in that names another workspace keeps capture off either way. Only the process environment and the host's files set these: no MCP tool,
 * gateway field or request body can reach them. Invalid caps switch capture off rather than falling back to a larger cap.
 */
export function captureServerConfig(env: NodeJS.ProcessEnv = process.env, opts: { quiet?: boolean } = {}): CaptureConfig | null {
  // quiet: a status read asks the same question as the route, so it must not log each refusal the route already logs.
  const say = (line: string): void => { if (!opts.quiet) process.stderr.write(line); };
  const workspace = (env.MVP_INSTANCE_ID ?? '').trim().toLowerCase();
  const opted = (env.RENOR_CAPTURE_SERVER_OPTIN ?? '').trim().toLowerCase();
  if (captureServerSwitchOff(env)) {
    // The off switch: exactly the earlier behaviour, an explicit per-workspace opt-in is required.
    if (!opted || !workspace || opted !== workspace) {
      if (opted) say('[capture] RENOR_CAPTURE_SERVER_OPTIN does not match MVP_INSTANCE_ID: capture stays off\n');
      return null;
    }
  } else {
    // Default on: a workspace with a capture key is captured. Nothing happens without a key (the common self-hosted case, silent);
    // an explicit opt-in that names another workspace still keeps capture off.
    if (!workspace) return null;
    if (opted && opted !== workspace) {
      say('[capture] RENOR_CAPTURE_SERVER_OPTIN does not match MVP_INSTANCE_ID: capture stays off\n');
      return null;
    }
    if (!opted && !env.RENOR_CAPTURE_KEY_FILE) return null;
  }
  if (!env.RENOR_CAPTURE_KEY_FILE) {
    say('[capture] RENOR_CAPTURE_KEY_FILE is unset: capture stays off\n');
    return null;
  }
  let key = '';
  try { key = fs.readFileSync(env.RENOR_CAPTURE_KEY_FILE, 'utf8').trim(); } catch {
    say('[capture] RENOR_CAPTURE_KEY_FILE cannot be read: capture stays off\n');
    return null;
  }
  if (!key && !(env.RENOR_CAPTURE_OWN_HW_URL ?? '').trim()) {
    say('[capture] RENOR_CAPTURE_KEY_FILE is empty: capture stays off\n');
    return null;
  }
  const maxUsdCall = env.RENOR_CAPTURE_MAX_USD_CALL === undefined ? CAPTURE_MAX_USD_CALL_DEFAULT : Number(env.RENOR_CAPTURE_MAX_USD_CALL);
  if (!Number.isFinite(maxUsdCall) || maxUsdCall < 0) {
    say('[capture] RENOR_CAPTURE_MAX_USD_CALL is invalid: capture stays off\n');
    return null;
  }
  const maxUsdDay = env.RENOR_CAPTURE_MAX_USD_DAY === undefined ? CAPTURE_MAX_USD_DAY_DEFAULT : Number(env.RENOR_CAPTURE_MAX_USD_DAY);
  if (!Number.isFinite(maxUsdDay) || maxUsdDay < 0) {
    say('[capture] RENOR_CAPTURE_MAX_USD_DAY is invalid: capture stays off\n');
    return null;
  }
  if ((env.RENOR_CAPTURE_OWN_HW_URL ?? '').trim()) {
    const ownHwUrl = ownHwCaptureUrl(env);
    const model = (env.RENOR_CAPTURE_MODEL ?? '').trim();
    if (!ownHwUrl || !model) {
      say('[capture] RENOR_CAPTURE_OWN_HW_URL needs an http(s) URL and RENOR_CAPTURE_MODEL: capture stays off\n');
      return null;
    }
    return { model, key, maxUsdCall, maxUsdDay, ownHwUrl };
  }
  return { model: (env.RENOR_CAPTURE_MODEL || CAPTURE_MODEL_DEFAULT).trim(), key, maxUsdCall, maxUsdDay };
}

/**
 * Whether the server capture arm would make paid calls: the same test the capture route applies (captureServerConfig, then a
 * priced model), with no logging. memory_status reports this, so it must agree with the route.
 */
export function captureServerOn(env: NodeJS.ProcessEnv = process.env): boolean {
  const cfg = captureServerConfig(env, { quiet: true });
  return cfg !== null && capturePrice(cfg) !== undefined;
}

/** The user turn sent to the model. Reserved and sent from the same string, so the cap bounds what is actually billed. */
export function captureUserContent(messages: ReadonlyArray<{ role: string; text: string; at: string | null }>): string {
  return JSON.stringify(messages);
}

/**
 * The most a call can cost, before it is made. Every UTF-8 byte of the request can be at most one input token (a byte-level
 * tokenizer never spends less than a byte per token), so bytes bound the input, each priced at the cache-write multiplier
 * (the dearest input price); the output is bounded by its cap.
 */
export function captureMaxUsd(content: string, price: CapturePrice): number {
  const inputBytes = Buffer.byteLength(captureSystemPrompt(), 'utf8') + Buffer.byteLength(content, 'utf8') + REQUEST_OVERHEAD_BYTES;
  return (inputBytes * price.input * CAPTURE_CACHE_WRITE_MULTIPLIER + CAPTURE_MAX_OUTPUT_TOKENS * price.output) / 1e6;
}

/** A digest of the settings a paid call runs under (no key, no text): what the call ledger records before each call. */
export function captureConfigDigest(config: Pick<CaptureConfig, 'model' | 'maxUsdCall' | 'maxUsdDay' | 'ownHwUrl'>, price: CapturePrice | undefined): string {
  const canonical = JSON.stringify({
    ...(config.ownHwUrl ? { own_hw: true } : {}),
    model: config.model,
    price,
    maxUsdCall: config.maxUsdCall,
    maxUsdDay: config.maxUsdDay,
    max_tokens: CAPTURE_MAX_OUTPUT_TOKENS,
    output_config: captureOutputConfig(config.model),
    system: crypto.createHash('sha256').update(captureSystemPrompt(), 'utf8').digest('hex'),
    cache: 'ephemeral',
  });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 16);
}

// Haiku 5.5 defaults to medium effort; structured extraction needs JSON, not a reasoning budget.
function captureOutputConfig(model: string): { effort: 'low' } | undefined {
  return /^claude-haiku-5-5(?:-|$)/.test(model) ? { effort: 'low' } : undefined;
}

const finiteTokens = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

/**
 * The one place an Anthropic Messages request body is built. Claude 5.x models reject `temperature` (HTTP 400 "temperature is
 * deprecated for this model"), so it is sent only to older models that still take it; today the capture call needs none.
 */
export function modelTakesTemperature(model: string): boolean {
  return !/^claude-[a-z]+-5(?:[-.]|$)/.test(model);
}

export function anthropicRequestBody(
  model: string,
  body: Record<string, unknown>,
  temperature?: number,
): Record<string, unknown> {
  const takesTemperature = temperature !== undefined && modelTakesTemperature(model);
  return { model, ...body, ...(takesTemperature ? { temperature } : {}) };
}

/** Status, error type and message of a failed upstream call (no key, no request text), bounded and scrubbed of anything key-shaped. */
export async function describeUpstreamError(response: Response): Promise<string> {
  let type = '';
  let message = '';
  try {
    const parsed = JSON.parse(await response.text()) as { error?: unknown };
    const e = parsed.error;
    if (typeof e === 'string') message = e;
    else if (e && typeof e === 'object') {
      const o = e as { type?: unknown; message?: unknown };
      if (typeof o.type === 'string') type = o.type;
      if (typeof o.message === 'string') message = o.message;
    }
  } catch { /* an unreadable body leaves only the status */ }
  const text = [String(response.status), type, message].filter(Boolean).join(' ').replace(/sk-[A-Za-z0-9_-]{8,}/g, '[redacted]');
  return text.slice(0, 300);
}

export async function extractCapture(
  messages: Array<{ role: string; text: string; at: string | null }>,
  config: { model: string; key: string; ownHwUrl?: string },
  fetchImpl: typeof fetch = fetch,
  diagnostics: CaptureDiagnostics = {},
  defaultDate?: string,
): Promise<CaptureResult | null> {
  Object.assign(diagnostics, { stop_reason: null, parsed: false, output_tokens: null });
  const fail = (reason: string): null => { diagnostics.failure = reason; return null; };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  if (config.ownHwUrl) {
    try { return await extractOwnHw(messages, { ...config, ownHwUrl: config.ownHwUrl }, fetchImpl, diagnostics, defaultDate, controller.signal, fail); }
    catch { return fail(controller.signal.aborted ? 'timeout' : 'request_failed'); }
    finally { clearTimeout(timer); }
  }
  try {
    const response = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': config.key, 'anthropic-version': '2023-06-01' },
      // The stable part (the system prompt) comes first and carries the cache breakpoint; the turn text is the only variable
      // part and comes after it, so the cached prefix is the same bytes on every call.
      body: JSON.stringify(anthropicRequestBody(config.model, {
        max_tokens: CAPTURE_MAX_OUTPUT_TOKENS,
        output_config: captureOutputConfig(config.model),
        system: [{ type: 'text', text: captureSystemPrompt(), cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: captureUserContent(messages) }],
      })),
    });
    if (!response.ok) {
      diagnostics.upstream = await describeUpstreamError(response);
      return fail('upstream_error');
    }
    const body = await response.json() as { stop_reason?: unknown; content?: Array<{ type?: string; text?: string }>; usage?: Record<string, unknown> };
    const stopReasons = ['end_turn', 'max_tokens', 'stop_sequence', 'tool_use', 'pause_turn', 'refusal', 'model_context_window_exceeded'];
    diagnostics.stop_reason = typeof body.stop_reason === 'string' && stopReasons.includes(body.stop_reason) ? body.stop_reason : null;
    diagnostics.output_tokens = finiteTokens(body.usage?.output_tokens);
    const content = Array.isArray(body.content) ? body.content : [];
    diagnostics.text_blocks = content.filter(x => x?.type === 'text').length;
    diagnostics.thinking_blocks = content.filter(x => x?.type === 'thinking' || x?.type === 'redacted_thinking').length;
    const raw = content.filter(x => x?.type === 'text').map(x => typeof x.text === 'string' ? x.text : '').join('');
    const parsed = parseCaptureReply(raw, diagnostics, defaultDate);
    diagnostics.parsed = parsed !== null;
    if (body.stop_reason === 'max_tokens' || body.stop_reason === 'model_context_window_exceeded') return fail('truncated_output');
    if (body.stop_reason === 'refusal' || body.stop_reason === 'pause_turn' || body.stop_reason === 'tool_use') return fail('incomplete_output');
    if (!raw.trim()) return fail('missing_text');
    if (!parsed) return fail('invalid_json');
    Object.assign(diagnostics, {
      observations: parsed.observations.length, rules: parsed.rules.length,
    });
    const inTokens = finiteTokens(body.usage?.input_tokens);
    const outTokens = finiteTokens(body.usage?.output_tokens);
    const cacheWriteTokens = finiteTokens(body.usage?.cache_creation_input_tokens);
    const cacheReadTokens = finiteTokens(body.usage?.cache_read_input_tokens);
    const price = ANTHROPIC_CAPTURE_PRICE_PER_MILLION[config.model];
    // Usage that is missing or malformed (any of the four counts) leaves the cost unknown (usd null): the caller keeps the
    // full reservation and saves nothing. input_tokens excludes cached tokens, so the three input kinds are priced apart.
    const known = inTokens !== null && outTokens !== null && cacheWriteTokens !== null && cacheReadTokens !== null;
    const usd = price && known
      ? (inTokens * price.input + cacheWriteTokens * price.input * CAPTURE_CACHE_WRITE_MULTIPLIER
        + cacheReadTokens * price.input * CAPTURE_CACHE_READ_MULTIPLIER + outTokens * price.output) / 1e6
      : null;
    return { ...parsed, inTokens, outTokens, cacheWriteTokens, cacheReadTokens, usd };
  } catch {
    return fail(controller.signal.aborted ? 'timeout' : 'request_failed');
  } finally {
    clearTimeout(timer);
  }
}

/** The own-hardware arm: same prompt and the same reply validation, an OpenAI-compatible request, no provider price. */
async function extractOwnHw(
  messages: Array<{ role: string; text: string; at: string | null }>,
  config: { model: string; key: string; ownHwUrl: string },
  fetchImpl: typeof fetch,
  diagnostics: CaptureDiagnostics,
  defaultDate: string | undefined,
  signal: AbortSignal,
  fail: (reason: string) => null,
): Promise<CaptureResult | null> {
  const response = await fetchImpl(config.ownHwUrl, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.key}` },
    body: JSON.stringify({
      model: config.model,
      max_tokens: CAPTURE_MAX_OUTPUT_TOKENS,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: captureSystemPrompt() }, { role: 'user', content: captureUserContent(messages) }],
    }),
  });
  if (!response.ok) {
    diagnostics.upstream = await describeUpstreamError(response);
    return fail('upstream_error');
  }
  const body = await response.json() as { choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown } }>; usage?: Record<string, unknown> };
  const choice = Array.isArray(body.choices) ? body.choices[0] : undefined;
  const finish = choice?.finish_reason;
  diagnostics.stop_reason = finish === 'stop' ? 'end_turn' : finish === 'length' ? 'max_tokens' : null;
  const outTokens = finiteTokens(body.usage?.completion_tokens);
  diagnostics.output_tokens = outTokens;
  const raw = typeof choice?.message?.content === 'string' ? choice.message.content : '';
  diagnostics.text_blocks = raw ? 1 : 0;
  const parsed = parseCaptureReply(raw, diagnostics, defaultDate);
  diagnostics.parsed = parsed !== null;
  if (finish === 'length') return fail('truncated_output');
  if (!raw.trim()) return fail('missing_text');
  if (!parsed) return fail('invalid_json');
  Object.assign(diagnostics, { observations: parsed.observations.length, rules: parsed.rules.length });
  const inTokens = finiteTokens(body.usage?.prompt_tokens);
  // Our own hardware has no per-token price: the charge is zero, and the usage counts are kept for the ledger.
  return { ...parsed, inTokens, outTokens, cacheWriteTokens: 0, cacheReadTokens: 0, usd: 0 };
}
