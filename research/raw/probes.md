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