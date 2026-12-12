import test from "node:test";
import assert from "node:assert/strict";

import { isContextOverflow, isRetryableAssistantError } from "@earendil-works/pi-ai";

import { readFileSync } from "node:fs";

import {
  applyWriterRewrite,
  clarifyWriterError,
  normalizeOverflowError,
  parseWriterError,
  summarizeHtmlError,
} from "../errors.ts";

/**
 * Recorded gateway bodies, verbatim, wrapped in the string pi-ai's adapter
 * composes (`<status> <body>`). Verified 2026-12-06 against api.writer.com by
 * driving `openAICompletionsApi().stream()` with a stub fetch — see
 * research/raw/probes.md § Error composition.
 */
const RECORDED = {
  auth401:
    '401 {"tpe":"fail.auth","errors":[{"description":"Invalid API key","key":"fail.auth.generic","extras":"status_code_401"}],"extras":null}',
  authNoKey:
    '401 {"tpe":"fail.auth","errors":[{"description":"No API key passed in","key":"fail.auth.generic","extras":"status_code_401"}],"extras":null}',
  model404:
    '404 {"tpe":"fail.not_found","errors":[{"description":"Model \'nope-xyz\' is not available for this organization. Call `/models` to view accessible models.","key":"fail.not_found.generic","extras":"status_code_404"}],"extras":null}',
  retention422:
    '422 {"tpe":"fail.input.validation","errors":[{"description":"prompt_cache_retention: Extra inputs are not permitted","key":"fail.input.validation.generic","extras":"status_code_422"}],"extras":null}',
  developerRole422:
    '422 {"tpe":"fail.input.validation","errors":[{"description":"messages.0.role: Input should be \'system\', \'user\', \'assistant\' or \'tool\'","key":"fail.input.validation.generic","extras":"status_code_422"}],"extras":null}',
  minTokens400:
    '400 {"tpe":"fail.input","errors":[{"description":"Invalid \'max_tokens\': integer below minimum value. Expected a value >= 16, but got 8 instead.","key":"fail.input.generic","extras":"status_code_400"}],"extras":null}',
} as const;

function assistant(errorMessage: string) {
  return {
    role: "assistant" as const,
    provider: "writer",
    api: "openai-completions",
    model: "palmyra-x6",
    timestamp: 0,
    content: [],
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "error" as const,
    errorMessage,
  };
}

test("parses the gateway envelope out of the composed message", () => {
  const parsed = parseWriterError(RECORDED.auth401);
  assert.equal(parsed?.status, 401);
  assert.equal(parsed?.tpe, "fail.auth");
  assert.equal(parsed?.description, "Invalid API key");
});

test("parses a bare envelope with no status prefix", () => {
  const parsed = parseWriterError(
    '{"errors":[{"description":"Rate limit exceeded"}],"tpe":"fail.rate_limit"}',
  );
  assert.equal(parsed?.status, undefined);
  assert.equal(parsed?.description, "Rate limit exceeded");
});

test("unparseable text yields null rather than a guess", () => {
  assert.equal(parseWriterError(""), null);
  assert.equal(parseWriterError("boom"), null);
  assert.deepEqual(parseWriterError("500 oops"), { status: 500 });
});

test("an auth failure becomes a sentence, and keeps the original", () => {
  const rewritten = clarifyWriterError(RECORDED.auth401);
  assert.ok(rewritten);
  assert.match(rewritten, /^writer: /);
  assert.match(rewritten, /Writer rejected the API key/);
  assert.match(rewritten, /app\.writer\.com/);
  assert.match(rewritten, /WRITER_API_KEY/);
  assert.ok(rewritten.includes(RECORDED.auth401), "the raw body must survive for debugging");
});

test("a model-not-found names the ids this account actually serves", () => {
  const rewritten = clarifyWriterError(RECORDED.model404);
  assert.ok(rewritten);
  assert.match(rewritten, /palmyra-x6/);
  assert.match(rewritten, /palmyra-x5/);
  assert.match(rewritten, /palmyra-x4/);
  assert.match(rewritten, /writer-agent-llm/);
  assert.ok(rewritten.includes("nope-xyz"));
});

test("a validation failure is labelled a request-shape bug, not a key problem", () => {
  for (const body of [RECORDED.retention422, RECORDED.developerRole422]) {
    const rewritten = clarifyWriterError(body);
    assert.ok(rewritten);
    assert.match(rewritten, /request shape/);
    assert.match(rewritten, /not a problem with your key/);
  }
  const minTokens = clarifyWriterError(RECORDED.minTokens400);
  assert.equal(minTokens, null, "a plain 400 is left to pi's own compositor");
});

/**
 * The one non-JSON dialect this gateway has. The fixture is the real body from a
 * session on 2026-12-07 (`anthropic/claude-opus-5.5`): a transient 502 whose
 * payload was 51 978 bytes of HTML. A recorded body, not a typed one.
 */
const HTML_502 = `502 ${readFileSync(new URL("./fixtures/writer-502.html", import.meta.url), "utf8")}`;

/**
 * The WAF page, recorded from a session on 2026-12-12: 71 blocks on
 * `google/gemini-4-carbon` over seven minutes after a 92-id probe sweep. The
 * fixture is rebuilt from the recorded excerpt — the plugin truncates before
 * storing, so the raw 50 KB page is not in the transcript.
 */
const HTML_403 = `403 ${readFileSync(new URL("./fixtures/writer-403.html", import.meta.url), "utf8")}`;

test("an HTML error page becomes one sentence", () => {
  const rewritten = summarizeHtmlError(HTML_502);
  assert.ok(rewritten);
  assert.ok(rewritten.length < 900, `still too long: ${rewritten.length} chars`);
  assert.match(rewritten, /^writer: HTML error page/);
  assert.match(rewritten, /502/);
  assert.match(rewritten, /WRITER's servers couldn't complete this request/);
  assert.match(rewritten, /Server error \| WRITER/);
  assert.doesNotMatch(rewritten, /@font-face|base64|Poppins/);
  assert.doesNotMatch(rewritten, /<[a-z/!]/i, "no markup may survive into the sentence");
});

test("the HTML rewrite keeps a 502 retryable", () => {
  const rewritten = summarizeHtmlError(HTML_502)!;
  assert.equal(isRetryableAssistantError(assistant(rewritten)), true, "a 502 must stay transient");
  assert.equal(isContextOverflow(assistant(rewritten)), false, "and must not trigger compaction");
});

test("a WAF 403 is described as a firewall block, not as a 5xx to retry", () => {
  const rewritten = summarizeHtmlError(HTML_403);
  assert.ok(rewritten);
  assert.ok(rewritten.length < 900, `still too long: ${rewritten.length} chars`);
  assert.match(rewritten, /^writer: HTML error page/);
  assert.match(rewritten, /403/);
  assert.match(rewritten, /web application firewall/i);
  assert.match(rewritten, /Request blocked \| WRITER/);
  assert.match(rewritten, /wait a minute before retrying/);
  assert.match(rewritten, /Switching models does not help/);
  // The generic 5xx advice is exactly wrong for a 403: it is not retried and
  // the model is irrelevant.
  assert.doesNotMatch(rewritten, /pi retries 5xx/);
  assert.doesNotMatch(rewritten, /switch model for a few minutes/);
  assert.doesNotMatch(rewritten, /<[a-z/!]/i, "no markup may survive");
  assert.equal(isRetryableAssistantError(assistant(rewritten)), isRetryableAssistantError(assistant(HTML_403)));
  assert.equal(isContextOverflow(assistant(rewritten)), false);
});

test("the HTML rewrite is idempotent and leaves JSON bodies alone", () => {
  const once = summarizeHtmlError(HTML_502)!;
  assert.equal(summarizeHtmlError(once), null);
  for (const body of Object.values(RECORDED)) {
    assert.equal(summarizeHtmlError(body), null, "a JSON envelope is not an HTML page");
  }
});

test("a non-HTML 5xx passes through untouched", () => {
  assert.equal(summarizeHtmlError("503 upstream unavailable"), null);
});

test("the rewrite is idempotent", () => {
  const once = clarifyWriterError(RECORDED.auth401);
  assert.ok(once);
  assert.equal(clarifyWriterError(once), null);
});

test("no rewrite turns a failure retryable, and no rewrite trips the overflow matcher", () => {
  for (const body of Object.values(RECORDED)) {
    const rewritten = applyWriterRewrite(body) ?? body;
    assert.equal(
      isRetryableAssistantError(assistant(rewritten)),
      isRetryableAssistantError(assistant(body)),
      `retryability changed for: ${rewritten.slice(0, 60)}`,
    );
    assert.equal(
      isContextOverflow(assistant(rewritten)),
      false,
      `overflow flag raised for: ${rewritten.slice(0, 60)}`,
    );
  }
});

test("a rate limit is still retryable", () => {
  const rateLimited = '429 {"tpe":"fail.rate_limit","errors":[{"description":"Rate limit exceeded"}]}';
  assert.equal(isRetryableAssistantError(assistant(rateLimited)), true);
  // and the rewrite chain leaves it alone
  assert.equal(applyWriterRewrite(rateLimited), null);
});

test("an overflow-shaped rejection is marked for auto-compaction", () => {
  const overflow =
    '400 {"tpe":"fail.input","errors":[{"description":"This model\'s maximum context length is 128000 tokens. However, your request resulted in 130501 tokens."}]}';
  const marked = normalizeOverflowError(overflow);
  assert.ok(marked?.startsWith("context_length_exceeded:"));
  assert.equal(isContextOverflow(assistant(marked!)), true, "pi now compacts");
  assert.equal(normalizeOverflowError(marked!), null, "idempotent");
});

test("a rate limit that mentions tokens is never laundered into a compaction", () => {
  const busy = "429 rate limit exceeded while counting tokens";
  assert.equal(normalizeOverflowError(busy), null);
});

test("a non-overflow 400 is not marked", () => {
  assert.equal(normalizeOverflowError(RECORDED.minTokens400), null);
  assert.equal(normalizeOverflowError(""), null);
});