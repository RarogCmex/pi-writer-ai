# pi-writer-ai

A [pi](https://pi.dev) provider for **Writer** (`api.writer.com`, Palmyra models).

It teaches pi to talk to the one surface this gateway actually serves —
OpenAI-compatible **chat completions** — with a curated four-model catalog, a
`/login` flow that validates the key for free, a live listing overlay that can
only add models, and error rewrites that turn the gateway's JSON envelopes into
sentences a human can act on.

> **In one line:** `api.writer.com` is an OpenAI-compatible chat endpoint in
> disguise. Its docs describe `POST /v1/chat`; the same body answers on
> `POST /v1/chat/completions`. Its `GET /v1/models` advertises one id while four
> ids generate. That gap is why this plugin exists.

---

## What this account can do (measured 2026-12-06)

| Capability | State | Evidence |
|---|---|---|
| Chat completions (OpenAI-shaped, streaming, usage in every chunk) | ✅ works | real generations on all four ids |
| Function/tool calling | ✅ works | `finish_reason: "tool_calls"` + a real read-file agent loop in pi |
| Structured output (`response_format: json_schema`) | ✅ works | returned exactly the requested object |
| Vision (image parts) | ✅ Palmyra X6 + X5, ❌ X4 + `writer-agent-llm` | green-only control image: X6/X5 answered "Green", X4 rejected upstream_4xx, the agent id answered "Orange" (blind) |
| Thinking (`reasoning_effort`) | ✅ honoured, ❌ cannot be disabled | `minimal` → `reasoning_tokens: 1`, `high` → `21` on the same prompt; `thinking:{…}` is a 422 |
| Anthropic-style `/v1/messages` | ❌ absent | not part of this gateway |
| OpenAI Responses `/v1/responses` | ❌ absent | gateway 404 envelope, checked with a real model |
| Legacy `/v1/completions` (`text_completion`) | ⚠️ exists, not registered | answered 200 for `palmyra-x6`; pi has no legacy-completions adapter and a coding agent does not need one |
| Embeddings | ❌ absent | `POST /v1/embeddings` → 404 |
| Knowledge graphs (`/v1/graphs`) | ⚠️ exists on the key, empty account | `GET /v1/graphs` → `{"data":[]}`; out of scope for a chat provider |
| Files (`/v1/files`) | ⚠️ exists on the key, empty account | `GET /v1/files` → `{"data":[]}`; out of scope |
| Writer Applications (`/v1/applications`) | ⚠️ exists on the key (one `generation` app) | `GET /v1/applications` returns app definitions; out of scope |

The three-state rule applies to the last four rows: they are **not chat surfaces
and are deliberately not registered**, not "unsupported".

---

## Models

| id | Name | Context | Max out | In $/1M | Out $/1M | Thinking | Vision |
|---|---|---|---|---|---|---|---|
| `writer-agent-llm` | Palmyra X6 (WRITER Agent) | 1M | 8 192 | 2.00 | 8.00 | `reasoning_effort` | no |
| `palmyra-x6` | Palmyra X6 | 1M | 8 192 | 2.00 | 8.00 | `reasoning_effort` | yes |
| `palmyra-x5` | Palmyra X5 | 1M | 8 192 | 0.60 | 6.00 | none | yes |
| `palmyra-x4` | Palmyra X4 | 128K | 4 096 | 2.50 | 10.00 | none | no |

**Provenance.** Prices and windows are the vendor's documented figures
(dev.writer.com/home/models, read 2026-12-06) — they are **not measured**. The
cap oracle on this gateway is dead: `max_tokens: 99999999` is *accepted* with a
normal completion instead of a 400 naming the ceiling, so a window cannot be
bracketed for free and an oversized prompt would be billed in full. Thinking
semantics and vision are measured (see `research/raw/probes.md`).

**Rerouting.** `palmyra-x5` echoes as `writer/palmyra-x5` and `palmyra-x4` as
`writer/palmyra-x4`; `palmyra-x6` and `writer-agent-llm` echo unchanged. The
display names do not hide this — the ids in `/model` are the ids you ask for.

**Per-model quirks worth knowing**

- `palmyra-x5` rejects `max_tokens < 16` (`400 … Expected a value >= 16`). The
  other three accept 4.
- `writer-agent-llm` shares Palmyra X6's price and window but does **not** see
  images. It is the only id `GET /v1/models` advertises.

---

## Install

```bash
# from this directory
pi -e ./index.ts            # try it without installing
pi install /path/to/pi-writer-ai
```

Then authenticate:

```bash
/login writer               # validates the key with GET /v1/models (free)
# or
export WRITER_API_KEY=...
```

`WRITER_BASE_URL` overrides the endpoint (proxy / regional host).

---

## Design notes

### One surface, pinned deliberately

`model.api` is `"openai-completions"` for every model, and the provider registers
exactly one adapter. A model whose `api` has no map entry fails closed instead of
silently using the wrong surface — which matters here because the gateway has an
undocumented second spelling (`/v1/chat`) that answers identically.

### Compat flags — each one is a probe result

| Flag | Value | Why |
|---|---|---|
| `maxTokensField` | `max_completion_tokens` | Both spellings are honoured; both `max_tokens: 8` and `max_completion_tokens: 4` truncated at the cap. The modern field stays. |
| `supportsReasoningEffort` | `true` | Measured behaviourally: `minimal` → 1 reasoning token, `high` → 21. |
| `thinkingFormat` | `openai` | `reasoning_effort` is a top-level string. `thinking: {…}` is a 422. |
| `supportsDeveloperRole` | `false` | `role: "developer"` → 422 `messages.0.role: Input should be 'system', 'user', 'assistant' or 'tool'`. |
| `supportsStore` | `false` | `store: true` returns 200 with no observable effect. Not sent at all; retention is **not investigated**, not "disabled". |
| `supportsLongCacheRetention` | `false` | `prompt_cache_retention: "24h"` → 422 `Extra inputs are not permitted`. Without this pin pi would send it on a long-retention request. |
| `supportsStrictMode` | `false` | `json_schema` is honoured for `response_format`; strict tool schemas are undocumented. |
| `supportsUsageInStreaming` / `supportsFinishReason` | `true` | Usage arrives in every SSE chunk; `finish_reason` is populated. |

### Thinking: a forced thinker with a hidden off switch

`thinkingLevelMap` for the X6 family is:

```ts
{ off: null, minimal: "minimal", low: "low", medium: "medium", high: "high", xhigh: null, max: null }
```

- `off: null` hides the level, because there is no working off switch — the
  gateway 422s on `thinking:{…}` and every response carries
  `reasoning_content`, even with no effort field.
- `xhigh` and `max` are accepted by the gateway but produced no distinguishable
  budget in probes, so they are unmapped (pi clamps them up to `high`, which
  preserves intent instead of leaking an internal level name).
- The X5/X4 models declare `reasoning: false` and **no map at all** — a map next
  to `reasoning: false` is a self-contradicting claim.

### Errors: no fetch wrapper needed

The house recipe starts with "print what pi composes from a recorded body". Done
— and the gateway's envelope survives the SDK intact:

```
401 {"tpe":"fail.auth","errors":[{"description":"Invalid API key","key":"fail.auth.generic"}],"extras":null}
```

So nothing has to be rescued from a dropped body. The rewrite is **readability
only**, applied in `message_end`:

1. auth 401 → a sentence naming the key page, `/login writer` and `WRITER_API_KEY`;
2. model 404 → the four ids this account actually serves;
3. validation 422 → "this is a request shape the gateway rejects, not your key";
4. every rewrite keeps the original text in the message;
5. overflow-shaped rejections get the `context_length_exceeded:` marker so pi's
   auto-compaction fires — with a rate-limit veto first, so a busy gateway can
   never trigger destructive compaction.

`test/errors.test.ts` asserts, against pi's *real* classifiers, that no rewrite
changes retryability in either direction and none trips the overflow matcher.

### Discovery: additive only

`fetchModels` calls `GET /v1/models`, drops everything already known (registered
**or** deliberately excluded, alias-normalised through the `writer/` prefix), and
adds the rest with conservative defaults (32K window, 4K output, zero price). It
never throws, is bounded by an 8s abort, and falls back to the static catalog on
any failure. On today's account it returns nothing, which is correct: the listing
is narrower than the service.

---

## Tests

```
npm test        # 61 offline tests, no network (a preload makes fetch throw)
npm run typecheck
npm run live    # explicit, spends fractions of a cent, prints a ledger
```

Layers, per the house pattern:

1. pure functions (`catalog`, `models`, `errors`, `discovery`, `provider`);
2. **wire-format** — pi-ai's real adapter, stub `fetch`, `onPayload` capture:
   every model × every thinking level, asserting the rejected fields
   (`store`, `prompt_cache_retention`, `thinking`) never appear and no internal
   level name leaks;
3. negative-safety against pi's real `isRetryableAssistantError` /
   `isContextOverflow`;
4. fake-pi entry tests, including pi's in-place `message_end` replacement order.

## What is verified live, and how

| Check | Cost class | Result |
|---|---|---|
| `GET /v1/models` returns 200 and advertises `writer-agent-llm` | free | pass |
| a garbage key is rejected with 401 and the rewrite is readable | free | pass |
| an impossible model id 404s and the rewrite names the served ids | free | pass |
| payload capture: no rejected field for any of the four models | free | pass |
| all four models answer at `max_tokens: 24` | billed (4 calls) | pass |
| `reasoning_effort` changes `reasoning_tokens` on both X6 ids | billed (4 calls) | pass |
| a tool call is emitted by `writer-agent-llm` | billed (1 call) | pass |
| real pi: `--list-models` shows 4 writer models with the right flags | free | pass |
| real pi: `pi -p` generation on `writer/palmyra-x6` | billed (1 call) | pass |
| real pi: dead key prints the rewritten sentence in **print mode** | free | pass |
| real pi: multi-turn agent loop reads a file and answers | billed (2 calls) | pass |

Ledger total for the full run: 12 rows, 9 billed, 109 output tokens — well under
one cent (see `research/raw/ledger.md`).

## What is NOT verified

- **Context windows and output caps** — documented, not measured (cap oracle
  dead). Treat 1M / 8 192 as vendor claims.
- **Overflow wording** — the gateway's own overflow text was never captured,
  because the only way to produce one is an oversized prompt that is billed in
  full if accepted. `errors.ts` matches the OpenAI-compatible dialects and marks
  the result; the first real overflow should be recorded and used to tighten the
  regex.
- **Prompt caching / retention** — `cached_tokens` has been 0 on every call and
  the gateway publishes no cache price. `cacheRead: 0` in the catalog is the
  honest "not reported"; it would under-report, never invent.
- **Rate limits** — the headers advertise `x-ratelimit-limit: 2000` per
  organization, but a 429 was never produced (deliberately).
- **`xhigh` / `max` effort** — accepted, no measurable budget difference.

## Layout

```
index.ts        pi-runtime boundary: one compat import, registerProvider, message_end
provider.ts     createProvider assembly, /login with the free key probe, base URL
catalog.ts      the four entries, USD prices, thinking maps, provenance notes
models.ts       catalog → pi Model, compat flags, family heuristics, known-id predicate
discovery.ts    GET /v1/models overlay: additive, bounded, never throws
errors.ts       envelope parsing, readable rewrites, overflow marking
test/           61 offline tests + the no-network/alias preload
live/check.ts   explicit harness with a cost-classed ledger
research/       raw probe output (keys masked) and the ledger
```

`secret.env` is gitignored from the first commit; `node_modules` symlinks are
machine-specific and also gitignored — see the recipe in `tsconfig.json`.