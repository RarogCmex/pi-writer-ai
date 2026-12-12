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

/**
 * The gateway has a second failure dialect: an HTML error PAGE instead of a JSON
 * envelope. Recorded from a real session (2026-12-07, `anthropic/claude-opus-5.5`):
 * a transient 502 whose body was 51 978 bytes of `<!DOCTYPE html>…<style>…base64
 * fonts…<title>Server error | WRITER</title>`. pi-ai puts the whole body into
 * `errorMessage`, so the user got a wall of CSS and the transcript carried ~13K
 * tokens of it. Everything below is about turning that back into a sentence.
 */
const HTML_ERROR_RE = /<!doctype html|<html[\s>]|<head[\s>]/i;
const HTML_TITLE_RE = /<title[^>]*>([^<]{1,200})<\/title>/i;
const HTML_META_TAG_RE = /<meta[^>]*name=["']description["'][^>]*>/i;
const HTML_META_DQ_RE = /content="([^"]{1,300})"/i;
const HTML_META_SQ_RE = /content='([^']{1,300})'/i;

/**
 * `<meta name="description" content="…">` where the value itself contains an
 * apostrophe (`WRITER's servers…`) — so the naive `["'][^"']*["']` form truncates
 * at the first apostrophe and reports "WRITER". Split the tag from the value and
 * match each quoting style separately.
 */
function metaDescription(html: string): string | undefined {
  const tag = HTML_META_TAG_RE.exec(html)?.[0];
  if (!tag) return undefined;
  const value = HTML_META_DQ_RE.exec(tag)?.[1] ?? HTML_META_SQ_RE.exec(tag)?.[1];
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
const HTML_EXCERPT_BYTES = 240;
const MODEL_NOT_FOUND_RE = /not available for this organization|fail\.not_found|model_not_found/i;
const VALIDATION_RE = /\b422\b|fail\.input\.validation|extra inputs are not permitted/i;

/**
 * The gateway's WAF has its own page (`Request blocked | WRITER`, 403). Recorded
 * from a real session on 2026-12-12: 71 blocks on `google/gemini-4-carbon` over
 * seven minutes after a 92-id probe sweep. It is NOT a 5xx and NOT model-bound,
 * so the generic "pi retries 5xx / switch model" advice would be a lie.
 */
const WAF_RE = /\b403\b|firewall|request blocked/i;

/**
 * Collapse an HTML error page into one readable line. Returns `null` for anything
 * that is not HTML, so the JSON path and the pass-through path are untouched.
 *
 * The original is NOT preserved in full here — it is 50 KB of markup and keeping
 * it defeats the purpose. A short excerpt plus the vendor's own `<title>` and
 * `<meta name="description">` is what a human needs; the status stays in the
 * text so pi's retry classifier keeps treating a 502 as transient.
 */
/**
 * Remove `<style>`/`<script>` WITH their contents. The observed 502 page is ~90%
 * one base64 `@font-face` block, and a plain tag stripper leaves the CSS behind.
 * The second pass handles a body that was truncated mid-`<style>` (which is what
 * a saved fixture looks like): everything from the opening tag on is dropped.
 */
function stripEmbeddedBlocks(html: string): string {
  return html
    .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(style|script)\b[^>]*>[\s\S]*$/i, " ");
}

export function summarizeHtmlError(message: string): string | null {
  if (!message || !HTML_ERROR_RE.test(message)) return null;
  if (message.startsWith("writer: HTML error page")) return null;

  const status = /^\s*(\d{3})\b/.exec(message)?.[1];
  const title = HTML_TITLE_RE.exec(message)?.[1]?.trim();
  const description = metaDescription(message);
  // Strip tags BEFORE truncating: slicing first can cut a tag in half, and an
  // unterminated `<meta name="description" content="WRITER's servers coul` then
  // survives the `<[^>]*>` removal because it has no closing `>`.
  const excerpt = stripEmbeddedBlocks(message)
    .replace(/^\s*\d{3}\s+/, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, HTML_EXCERPT_BYTES)
    .trim();

  const head = [
    status ? `${status}` : "error",
    "Writer returned an HTML error page instead of an API response",
  ].join(" — ");
  const said = [description, title ? `page title: ${title}` : undefined]
    .filter(Boolean)
    .join("; ");

  const waf = Boolean(
    (status && WAF_RE.test(status)) ||
      (description && WAF_RE.test(description)) ||
      (title && WAF_RE.test(title)) ||
      WAF_RE.test(excerpt),
  );

  const advice = waf
    ? "This is a web-application-firewall block, not your key and not the model id — it is usually " +
      "transient: wait a minute before retrying and do not hammer the gateway. Switching models does " +
      "not help, because the block is on the request, not the model. "
    : "This is the gateway, not your key and not the model id — pi retries 5xx automatically; " +
      "if it persists, switch model for a few minutes. ";

  return (
    `writer: HTML error page (${head}). ` +
    (said ? `The page says: ${said}. ` : "") +
    advice +
    `First bytes: ${excerpt}`
  );
}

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
  // HTML first: an error page can contain words any later matcher would misread.
  steps: [summarizeHtmlError, normalizeOverflowError, clarifyWriterError],
};

export function applyWriterRewrite(message: string, plan: RewritePlan = DEFAULT_PLAN): string | null {
  for (const step of plan.steps) {
    const rewritten = step(message);
    if (rewritten) return rewritten;
  }
  return null;
}