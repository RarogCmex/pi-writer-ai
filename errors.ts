/**
 * Error shaping for the Writer gateway.
 *
 * Step 0 of the house error recipe is "print what pi composes from a recorded
 * body" — done, and the answer changes the design: this gateway's error envelope
 * (`{"tpe":"fail.auth","errors":[{"description":"…"}]}`) SURVIVES pi-ai's
 * flattening intact. A recorded 401 reaches the adapter as
 *
 *   401 {"tpe":"fail.auth","errors":[{"description":"Invalid API key","key":"fail.auth.generic"}],"extras":null}
 *
 * so nothing has to be rescued from a dropped body: the status and the vendor's
 * own `tpe` are already in the string, and pi's classifiers can read it. What is
 * missing is only READABILITY — the user sees a wall of escaped JSON. That is
 * the entire job of this module, and it is deliberately the small one:
 *
 *   1. an auth failure becomes a sentence naming the key page and the two ways
 *      to supply a key;
 *   2. a model-not-found becomes the list of ids this account actually serves;
 *   3. a validation failure becomes the field name plus a hint that this is a
 *      request-shape bug, not a credential problem (the distinction a user
 *      cannot make from `422 fail.input.validation`);
 *   4. an overflow-shaped rejection gets the `context_length_exceeded:` marker so
 *      pi's auto-compaction fires.
 *
 * Two invariants every rewrite keeps, both asserted in test/errors.test.ts:
 *   - the original text stays in the message, so debugging is never made worse;
 *   - the rewrite never makes a failure retryable that was not, and never trips
 *     the overflow matcher by accident — pi matches on TEXT, not on status.
 */

const OVERFLOW_MARKER = "context_length_exceeded";

/**
 * Rate limits must never be laundered into a compaction trigger. Checked before
 * the overflow matcher, because a busy gateway's 429 text can mention tokens.
 */
const RATE_LIMIT_RE = /\b429\b|rate limit|too many requests|quota/i;

/**
 * Overflow wordings. The gateway's own overflow text was NOT captured: the cap
 * oracle is dead (see catalog.ts), and an oversized prompt is billed if accepted,
 * so the probe is deliberately not run. These patterns cover the OpenAI-compatible
 * dialects this endpoint is built on plus the phrasing Writer's docs use; each is
 * a hypothesis to be re-checked the first time a real overflow is seen.
 */
const OVERFLOW_RE =
  /context[_ ]length[_ ]exceeded|maximum context length|context window|too many tokens|input is too long|prompt is too long|exceed(?:s|ed)? (?:the )?(?:max(?:imum)? )?(?:context|prompt|input)[_ ]?(?:length|tokens|size)|tokens exceed/i;

const AUTH_RE = /\b401\b|invalid api key|no api key|unauthori[sz]ed|fail\.auth/i;
const MODEL_NOT_FOUND_RE = /not available for this organization|fail\.not_found|model_not_found/i;
const VALIDATION_RE = /\b422\b|fail\.input\.validation|extra inputs are not permitted/i;

export interface WriterErrorDetails {
  status?: number;
  tpe?: string;
  description?: string;
}

interface WriterEnvelope {
  tpe?: unknown;
  errors?: unknown;
}

function firstDescription(errors: unknown): string | undefined {
  if (!Array.isArray(errors)) return undefined;
  for (const item of errors) {
    if (item && typeof item === "object" && typeof (item as { description?: unknown }).description === "string") {
      const description = (item as { description: string }).description.trim();
      if (description) return description;
    }
  }
  return undefined;
}

/**
 * Pull the vendor's structured fields out of the composed error string. Accepts
 * `401 {"tpe":…}` (what the adapter produces) and a bare JSON envelope.
 */
export function parseWriterError(message: string): WriterErrorDetails | null {
  if (!message) return null;
  const statusMatch = /^\s*(\d{3})\b/.exec(message);
  const status = statusMatch ? Number(statusMatch[1]) : undefined;

  const braceIndex = message.indexOf("{");
  if (braceIndex >= 0) {
    const candidate = message.slice(braceIndex).trim();
    try {
      const parsed = JSON.parse(candidate) as WriterEnvelope;
      const description = firstDescription(parsed.errors);
      const tpe = typeof parsed.tpe === "string" ? parsed.tpe : undefined;
      if (description || tpe) return { status, tpe, description };
    } catch {
      // Not JSON after the status — fall through to the text-only path.
    }
  }
  return status === undefined ? null : { status };
}

/** Body of the readable sentence for a parsed error, without the original. */
function explain(details: WriterErrorDetails, message: string): string | null {
  const description = details.description ?? "";

  if (details.status === 401 || AUTH_RE.test(description) || details.tpe === "fail.auth") {
    return (
      "Writer rejected the API key" +
      (description ? ` (${description})` : "") +
      ". Create or check an organization API key with the `Models` permission at https://app.writer.com, " +
      "then run `/login writer` or export `WRITER_API_KEY`. " +
      `Original: ${message}`
    );
  }

  if (MODEL_NOT_FOUND_RE.test(description) || details.tpe === "fail.not_found") {
    return (
      "That model is not available to this Writer organization. " +
      "This account serves `writer-agent-llm`, `palmyra-x6`, `palmyra-x5` and `palmyra-x4`; " +
      "pick one with `/model`. " +
      `Original: ${message}`
    );
  }

  if (details.status === 422 || VALIDATION_RE.test(description) || details.tpe === "fail.input.validation") {
    return (
      "Writer rejected the request shape" +
      (description ? `: ${description}` : "") +
      ". This is a field the gateway does not accept, not a problem with your key or balance. " +
      `Original: ${message}`
    );
  }

  return null;
}

/**
 * Readable rewrite for any writer error, or `null` when nothing should change.
 * Idempotent: an already-rewritten message is returned as `null`.
 */
export function clarifyWriterError(message: string): string | null {
  if (!message) return null;
  if (message.startsWith("writer:")) return null;
  const details = parseWriterError(message);
  if (!details) return null;
  const explained = explain(details, message);
  return explained ? `writer: ${explained}` : null;
}

/**
 * Prefix an overflow-shaped rejection with the marker pi's overflow classifier
 * looks for, so auto-compaction runs instead of the turn dying. Returns `null`
 * when the message is not an overflow, is a rate limit, or is already marked.
 */
export function normalizeOverflowError(message: string): string | null {
  if (!message) return null;
  if (RATE_LIMIT_RE.test(message)) return null;
  if (!OVERFLOW_RE.test(message)) return null;
  if (message.includes(OVERFLOW_MARKER)) return null;
  return `${OVERFLOW_MARKER}: ${message}`;
}

export interface RewritePlan {
  /** Ordered rewrites; the first non-null wins. */
  steps: Array<(message: string) => string | null>;
}

/**
 * The ordered chain applied in `message_end`. Overflow first so an overflow that
 * also looks auth-ish still triggers compaction; readability second.
 */
export const DEFAULT_PLAN: RewritePlan = {
  steps: [normalizeOverflowError, clarifyWriterError],
};

export function applyWriterRewrite(message: string, plan: RewritePlan = DEFAULT_PLAN): string | null {
  for (const step of plan.steps) {
    const rewritten = step(message);
    if (rewritten) return rewritten;
  }
  return null;
}