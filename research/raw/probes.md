# Live probe log — api.writer.com, 2026-12-06

Keys: two organization keys (`KEY1`, `KEY2`), both accepted, identical `GET /v1/models`
(one id). Fingerprints are not recorded here; spend is itemized in `ledger.md`.

Everything below is the raw record behind the catalog and the README claims.
Nothing in this file was typed from memory; each line is copied from a response.

## 1. Keys and listing

```
GET /v1/models  (KEY1) -> 200
{"models":[{"id":"writer-agent-llm","name":"Palmyra X6"}]}

GET /v1/models  (KEY2) -> 200  identical body

GET /v1/models  (no Authorization) -> 401
{"tpe":"fail.auth","errors":[{"description":"No API key passed in","key":"fail.auth.generic","extras":"status_code_401"}],"extras":null}

response headers:
  x-ratelimit-limit: 2000
  x-ratelimit-remaining: 1998
  x-ratelimit-scope: organization
```

## 2. Model existence — every catalog id answered a real call

```
POST /v1/chat  {"model":"palmyra-x6", ...}            -> 200, echoed model "palmyra-x6"
POST /v1/chat  {"model":"palmyra-x5", ...}            -> 200, echoed model "writer/palmyra-x5"
POST /v1/chat  {"model":"palmyra-x4", ...}            -> 200, echoed model "writer/palmyra-x4"
POST /v1/chat  {"model":"writer-agent-llm", ...}      -> 200, echoed model "writer-agent-llm"
POST /v1/chat  {"model":"nope-xyz", ...}              -> 404
{"tpe":"fail.not_found","errors":[{"description":"Model 'nope-xyz' is not available for this organization. Call `/models` to view accessible models.","key":"fail.not_found.generic","extras":"status_code_404"}],"extras":null}
```

## 3. Surfaces

```
POST /v1/chat/completions   -> 200 (identical body shape to /v1/chat)
POST /v1/chat               -> 200 (documented surface)
POST /v1/responses          -> 404, gateway envelope, with a REAL model id
GET  /v1/models/{id}        -> 404 (no per-model retrieve)
GET  /v1/embeddings         -> n/a; POST /v1/embeddings -> 404
POST /v1/completions        -> 200 text_completion
GET  /v1/graphs             -> 200 {"data":[],"first_id":null,"last_id":null,"has_more":false}
GET  /v1/files              -> 200 {"data":[],"has_more":false,"first_id":null,"last_id":null}
GET  /v1/applications       -> 200, one deployed `generation` app ("[Copy] Localized copy")
GET  /v1/me                 -> 404
GET  /v1/chat/models        -> 404 {"detail":"Not Found"}   (Starlette catch-all, route miss)
```

## 4. Cap oracle — DEAD

```
POST /v1/chat/completions  {"model":"palmyra-x6","max_tokens":99999999}  -> 200 completion
POST /v1/chat              {"model":"palmyra-x5","max_tokens":99999999}  -> 200 completion
```

`max_tokens` above any plausible ceiling is ACCEPTED. No rejection names a
ceiling, so the context window cannot be bracketed for free. These accepted
calls are itemized in the ledger (they were expected to be free and were not).

## 5. Per-model output floor

```
palmyra-x5  max_tokens=8   -> 400
{"tpe":"fail.input","errors":[{"description":"Invalid 'max_tokens': integer below minimum value. Expected a value >= 16, but got 8 instead.","key":"fail.input.generic","extras":"status_code_400"}],"extras":null}
palmyra-x6  max_tokens=4   -> 200, finish_reason "length"
palmyra-x4  max_tokens=4   -> 200, finish_reason "length"
writer-agent-llm max_tokens=4 -> 200, finish_reason "length"
```

## 6. Thinking control — measured, not assumed

Identical prompt ("How many r letters in strawberry?"), cap 200:

```
reasoning_effort=minimal -> reasoning_tokens: 1,  reasoning_content: "s"
reasoning_effort=high    -> reasoning_tokens: 21, reasoning_content: "Simple: strawberry has …"
```

Second run ("ok", cap 16) — all of `minimal|low|medium|high` truncate at the cap
because reasoning consumes the budget; `xhigh|max|none` complete.

Off switch:

```
{"thinking":{"type":"disabled"}} -> 422
{"tpe":"fail.input.validation","errors":[{"description":"thinking: Extra inputs are not permitted","key":"fail.input.validation.generic","extras":"status_code_422"}],"extras":null}
```

Conclusion: a forced thinker with a variable budget. `off` maps to `null` in the
catalog; `minimal` is the cheapest reachable level.

`palmyra-x5` / `palmyra-x4` responses carry `reasoning: null` (X5 also carries
an encrypted `reasoning_details` array from the router) and
`reasoning_tokens: 0` — they are not reasoning models.

## 7. Fields the gateway rejects (each a compat flag)

```
{"prompt_cache_retention":"24h"} -> 422
{"tpe":"fail.input.validation","errors":[{"description":"prompt_cache_retention: Extra inputs are not permitted","key":"fail.input.validation.generic","extras":"status_code_422"}],"extras":null}

{"role":"developer"} -> 422
{"tpe":"fail.input.validation","errors":[{"description":"messages.0.role: Input should be 'system', 'user', 'assistant' or 'tool'","key":"fail.input.validation.generic","extras":"status_code_422"}],"extras":null}

{"store":true} -> 200 (accepted, no observable effect)
{"prompt_cache_key":"abc123"} -> 200 (accepted; pi does not send it on this host)
```

`max_completion_tokens: 4` and `max_tokens: 8` BOTH truncate at the cap, so both
spellings are honoured.

## 8. Tools and structured output

```
tools:[{type:"function", function:{name:"get_weather", …}}]
  -> 200, finish_reason "tool_calls",
     tool_calls:[{id:"chatcmpl-tool-…", function:{arguments:"{\"city\": \"Paris\"}", name:"get_weather"}, type:"function"}]

response_format:{type:"json_schema", json_schema:{…{a: integer}…}}
  -> 200, content "{\"a\": 1}"
```

## 9. Vision — with a colour control, not a yes/no

Two generated PNGs (64×64, solid fill). Prompt: "What single color fills this
image? Answer with one word." The text-only control was run first.

```
green image, palmyra-x5      -> "Green"   (prompt_tokens 1101 — image tokens billed)
green image, palmyra-x6      -> "Green"   (prompt_tokens 108)
green image, writer-agent-llm-> "Orange"  <-- blind
green image, palmyra-x4      -> 400 {"tpe":"fail.input","errors":[{"description":"Bad request","key":"fail.input.upstream_4xx","extras":{"upstream_status_code":400,"upstream_provider":null}}]}
red image,   palmyra-x5      -> "Red"
```

A red-image first attempt with a hand-built base64 PNG was rejected
(`image_url.url does not match its declared image format`) — the control that
stopped a false "vision unsupported" finding.

## 10. Error composition through pi-ai's real adapter

Driving `openAICompletionsApi().stream()` with a stub fetch that returns the
recorded bodies:

```
401 json -> "401 {\"tpe\":\"fail.auth\",\"errors\":[{\"description\":\"Invalid API key\"…}],\"extras\":null}"
401 text -> "401 Invalid API key"
404 json -> "404 {\"tpe\":\"fail.not_found\",…}"
422 json -> "422 {\"tpe\":\"fail.input.validation\",…}"
429 json -> "429 {\"tpe\":\"fail.rate_limit\",…}"
```

The body survives the SDK. No fetch-wrapper is needed; the rewrite is
readability only.

## 11. Byte-shape the docs describe vs what answers

The docs (dev.writer.com) document `POST /v1/chat` with `model: "palmyra-x6"`.
The real gateway answers the same body on `/v1/chat` AND on the OpenAI spelling
`/v1/chat/completions`, and returns OpenAI-shaped chunks with extra fields
(`provider: "writer"`, `is_byok`, `cost: null`, `reasoning_content`,
`completion_tokens_details.accepted_prediction_tokens` /
`rejected_prediction_tokens`). `usage.cost` is always `null` — pi prices from the
catalog.
---

## 12. Anthropic Messages — absent (route miss, proven)

```
POST /v1/messages          (real model palmyra-x6)     -> 404 {"description":"Not found"}
POST /v1/responses         (real model palmyra-x6)     -> 404 {"description":"Not found"}   <- known absent control
POST /v1/chat              (real model palmyra-x6)     -> 200 completion                      <- control: existing route
GET  /v1/messages                                       -> 404 {"description":"Not found"}
POST /v1/messages/count_tokens                          -> 404 {"description":"Not found"}
POST /messages             -> 403 CSRF validation failed  (website edge, not the API)
POST /anthropic/v1/messages-> 403 CSRF validation failed
```

`dev.writer.com/llms-full.txt`: **zero** occurrences of `/v1/messages`. The
documented generation endpoints are `POST /v1/chat`, `POST /v1/chat/completions`
and `POST /v1/completion`.

Conclusion: pi's `anthropic-messages` adapter has nothing to talk to here. The
Claude models are reachable, but only in OpenAI chat-completions shape.

## 13. Third-party availability (404 = not enabled, 502 = enabled but upstream down)

```
200: anthropic/claude-fable-5.2, claude-haiku-5.5, claude-opus-4.5, claude-opus-4.7,
     claude-opus-5.5, claude-sonnet-4.6, claude-sonnet-5, claude-sonnet-5.5
200: deepseek/deepseek-v4-flash, deepseek-v4-pro, deepseek-v4.1-flash
200: google/gemini-3-flash-preview, gemini-3.5-flash-lite, gemini-3.7-flash,
     gemini-3.8-flash, gemini-4-argon
200: moonshotai/kimi-k2.5, kimi-k2.6
200: openai/gpt-5.4-nano, gpt-5.5, gpt-5.6-luna, gpt-5.6-sol, gpt-5.6-terra,
     gpt-6-luna, gpt-6-luna-pro, gpt-6-sol, gpt-6-sol-pro, gpt-6-astra,
     gpt-6.1-sol, gpt-6.1-terra, gpt-6.2-sol, gpt-6.2-sol-pro, gpt-6.2-astra
200: z-ai/glm-5
404: anthropic/claude-opus-5, anthropic/claude-sonnet-4.5, google/gemini-4-neon,
     google/gemini-omni-flash-preview
502 (retried, stable): google/gemini-3.1-pro-preview, gemini-3.5-flash,
     gemini-3.6-flash, gemini-4-carbon, gemini-4-hydrogen, z-ai/glm-4.7,
     z-ai/glm-5.1, openai/gpt-oss-120b
502 once then 200: google/gemini-3.8-flash
```

Every 200 echoed its own requested id — no silent rerouting on third-party rows.

## 14. Third-party capability probes

```
cap oracle (max_tokens 99999999): claude-sonnet-5.5 200, gpt-6-sol 200, deepseek-v4-pro 200
  -> dead for third-party too; windows remain estimates.

reasoning_effort on claude-sonnet-5.5, identical prompt:
  minimal -> identical answer, reasoning: null, no reasoning_tokens delta
  high    -> identical answer, reasoning: null, no reasoning_tokens delta
  -> accepted and ignored; catalog publishes no thinking control.

vision, green control then red control:
  anthropic/claude-sonnet-5.5  Green / Red
  anthropic/claude-opus-5.5    Green
  openai/gpt-6-sol             Green / Red
  openai/gpt-5.6-luna          Green
  google/gemini-4-argon        Green / Red   (prompt_tokens 1132 — image genuinely billed)
  moonshotai/kimi-k2.6         Green
  deepseek/deepseek-v4-pro     502 (not probed)
  z-ai/glm-5                   502 (not probed)
```

## 15. Prompt caching — REAL on Palmyra (intermittent), absent on third-party, unpriced

The prose docs never discuss caching, but `prompt_token_details.cached_tokens` is
a **required** field in the OpenAPI schema on the chat-completion page — the
contract promises a counter even though the pricing page names no cache rate.

Identical prefix (~2 200 tokens, "The quick brown fox…" × 150), four calls each,
2 s apart:

```
palmyra-x5 #1   prompt=2223 cached=2048 write=0
palmyra-x5 #2   prompt=2223 cached=2048 write=0
palmyra-x5 #3   prompt=2223 cached=0
palmyra-x5 #4   prompt=2223 cached=2048 write=0
palmyra-x6 #1   prompt=2185 cached=0
palmyra-x6 #2   prompt=2185 cached=2048
palmyra-x6 #3   prompt=2185 cached=0
palmyra-x6 #4   prompt=2185 cached=2048
writer-agent-llm #1 prompt=2185 cached=0
writer-agent-llm #2 prompt=2185 cached=2048
writer-agent-llm #3 prompt=2185 cached=2048
writer-agent-llm #4 prompt=2185 cached=0
anthropic/claude-haiku-5.5 #1..#4 (3465-token prefix) cached=0 every time
```

Reading: a 2 048-token block is being reused on Writer's own models, but the hit
is a coin flip (2/4) — consistent with per-node or per-replica caches in front of
a router. Third-party models show no hits at all on a longer prefix.

Earlier negative (recorded, then corrected): the first probe used
`anthropic/claude-haiku-5.5` only and concluded "no caching". That conclusion was
wrong about the family and right about the model — a one-model negative is not a
provider negative. Same lesson as the vision controls.

Consequence for the plugin: `promptCache` stays UNdeclared. TTL is undocumented,
the hit rate is a coin flip, and a cache-warming request is billed whether or not
the next call hits. `cacheRead` stays 0 in the catalog because no discounted rate
is published — a hit may well cost the same as a miss.

## 16. Built-in tool surface — what the gateway actually accepts

```
custom function tool                    -> 200, finish_reason "tool_calls"     WORKS
{"type":"llm","function":{"model":…}}   -> 200, prompt_tokens 264 (tool spec) WORKS  (model delegation)
{"type":"graph","function":{"graph_ids":[]}} -> 400 "must be a non-empty list"  ACCEPTED, needs a graph
{"type":"web_search"}                   -> 400 {"description":"Tool type 'web_search' is not supported"}
GET  /v1/tools/web-search               -> 405 Method Not Allowed      (route EXISTS)
POST /v1/tools/web-search {"query":"…"} -> 500 {"description":"Unhandled exception"} after 61.2 s
POST /v1/tools/nope-tool                -> 404 "No route matched with those values"
POST /v1/tools/pdf-parser/{file_id}     -> deprecated, removed 2025-12-22 per docs
```

So: no web search on this key. The prebuilt tool name is rejected outright, and
the standalone endpoint exists but fails server-side after a minute. Knowledge
Graph tools are real but need a populated graph (the account has none).

## 17. The second failure dialect: an HTML error PAGE (2026-12-07)

A real pi session (`01a24fa5-…`, model `writer/anthropic/claude-opus-5.5`) failed
twice with a body that is not JSON at all:

```
502 <!DOCTYPE html>
<html lang="en"><head>
<meta name="description" content="WRITER's servers couldn't complete this request.">
<title>Server error | WRITER</title>
<style>@font-face{font-family:"Poppins";…base64 woff2…}</style>
…
```

51 978 bytes. pi-ai puts the entire body into `errorMessage`, so the bubble was a
wall of markup and the transcript carried ~13K tokens of it. The session shows a
retry ("Retry the previous request.") that hit the same 502, then stopped.

The event was TRANSIENT: three identical raw calls to
`anthropic/claude-opus-5.5` right after the session returned 200 each time.

Handling (errors.ts, `summarizeHtmlError`):
- `<style>`/`<script>` are removed WITH their contents (the page is ~90% a
  base64 font block); a truncated body without a closing tag is cut from the
  opening tag to the end;
- tags are stripped BEFORE the excerpt is truncated, otherwise a half-cut
  `<meta …` survives the tag regex;
- `<title>` and `<meta name="description">` are lifted out — the description
  contains an apostrophe (`WRITER's servers…`), so both quoting styles are
  matched separately;
- the status stays in the sentence, so pi's retry classifier keeps treating it
  as transient (asserted: `isRetryableAssistantError` is true before AND after).

Verified end-to-end through real pi against a local fake gateway replaying the
recorded 502 page: the bubble is one 340-character sentence, exit code 0.
