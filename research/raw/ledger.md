# Spend ledger — 2026-12-06

`usage.cost` from the gateway is always `null`; these figures are **derived**
(documented price × reported tokens), not reported by the gateway. Marked as
derived on purpose: this gateway does not speak a spend figure.

Prices used: X6 $2.00 in / $8.00 out per 1M; X5 $0.60 / $6.00; X4 $2.50 / $10.00.

## Session probes (research, Phases 0–2)

| # | Call | Model | Class | Tokens |
|---|---|---|---|---|
| 1 | models listing ×2 keys, no-auth control ×1 | — | free (GET) | 0 |
| 2 | surface matrix: `/chat`, `/chat/completions`, `/responses`, `/completions` with an impossible id | — | free (rejected) | 0 |
| 3 | cap oracle `max_tokens: 99999999` × 5 ids × 2 surfaces | x6 / x5 / x4 / agent | **billed** — expected rejection, was accepted | ~10 calls, 4–42 out each |
| 4 | empty body / auth ordering × 4 | — | free (400/401) | 0 |
| 5 | thinking levels `minimal|low|medium|high|xhigh|max|none` × 1 | x6 | billed | 7 calls, capped 16, several truncated |
| 6 | `reasoning_effort` gradient, cap 200 × 2 | x6 | billed | reasoning_tokens 1 vs 21, out 24 vs 80 |
| 7 | field rejection probes (`thinking`, `prompt_cache_retention`, `store`, `prompt_cache_key`, `developer`) | x6 | free (422/200-no-effect) | 2 accepted × ~4 out |
| 8 | tool call | x6 | billed | in 231, out 13 |
| 9 | `json_schema` | x6 | billed | in 85, out 9 |
| 10 | vision controls, green + red images × 4 ids | x5 / x6 / agent / x4 | billed on 3, free on x4 (400) | prompt 1101 (x5), 108 (x6) |

Rough derived total for the probe phase: **< $0.01**. The only calls that
exceeded their expected class are the seven `max_tokens: 99999999` acceptances —
recorded above as the documented cap-oracle failure, not hidden.

## `npm run live` — final run

12 ledger rows, 9 billed, 109 output tokens.

| check | surface | status | in | out | reasoning |
|---|---|---|---|---|---|
| list models | GET /models | 200 | — | — | — (free) |
| garbage key | POST /chat/completions | 401 | — | — | — (free) |
| unknown model | POST /chat/completions | 404 | — | — | — (free) |
| chat completes | `writer-agent-llm` | 200 | 80 | 4 | 1 |
| chat completes | `palmyra-x6` | 200 | 80 | 4 | 1 |
| chat completes | `palmyra-x5` | 200 | 118 | 3 | 0 |
| chat completes | `palmyra-x4` | 200 | 33 | 1 | 0 |
| thinking minimal | `palmyra-x6` | 200 | 82 | 18 | 1 |
| thinking high | `palmyra-x6` | 200 | 82 | 24 | 3 |
| thinking minimal | `writer-agent-llm` | 200 | 82 | 18 | 1 |
| thinking high | `writer-agent-llm` | 200 | 82 | 24 | 3 |
| tool call | `writer-agent-llm` | 200 | 232 | 13 | — |

Derived: ≈1039 prompt + 109 completion tokens across four models. Worst case
(all X6 at $2/$8) is under **$0.003**.

## Real-pi pass (Phase 5)

| check | class | result |
|---|---|---|
| `pi --list-models` | free | 4 writer models, correct windows/flags |
| `pi -p` on `writer/palmyra-x6` | billed (1 call, short) | "OK" |
| dead key, `pi -p` | free (401) | rewritten sentence reached stdout |
| agent loop: read `note.txt`, answer with the code | billed (~2 calls) | `7391-plum` |

**Total session spend: well under $0.02 derived.** No long generation, no
context fill, no cache-warming, no repeated retries.
## Second pass — third-party discovery (2026-12-06, same session)

| Probe | Count | Class |
|---|---|---|
| availability sweep, 25 ids x 1 call at cap 16 | 25 calls, 20 answered | billed, ≤24 out each |
| retry the 502 family | 10 calls, 1 recovered | billed |
| cap oracle on 3 third-party ids | 3 accepted (oracle dead) | billed, ≤24 out |
| `reasoning_effort` gradient on Claude | 2 | billed, ≤24 out |
| vision control (green + red) on 8 ids | 8 green + 3 red | billed, ≤32 out |

Worst case: all of the above on `gpt-6-astra` ($50/1M out) at 24 tokens ≈ $0.0012
per call. Measured total for this pass stays **under $0.02** derived.

`npm run live` after the catalog expansion: 18 rows, 15 billed, 137 output tokens.

## Third probe pass — caching and built-in tools

| Probe | Class | Cost |
|---|---|---|
| `web_search` tool type (400) | free (rejected) | — |
| `/v1/tools/web-search` POST (500 after 61 s) | free (failed before billing) | — |
| `graph` tool with empty ids (400) | free (rejected) | — |
| `llm` tool delegation (200) | billed | prompt 264, out 5 |
| prompt-cache control: 3 × 3 465-token prefix | billed | 10 395 input tokens ≈ $0.001 on haiku-5.5 |

## Cache re-probe (after the docs dig)

| Probe | Calls | Class |
|---|---|---|
| `palmyra-x6` / `palmyra-x5` / `writer-agent-llm`, ~2.2K-token prefix | 12 | billed |
| `palmyra-x5` / `palmyra-x6` with a 2.1K system prompt | 4 | billed |
| `anthropic/claude-haiku-5.5`, 3.5K prefix | 4 + 3 earlier | billed |

≈ 45 000 input tokens in total. On X6 ($2/1M) that is ≈ $0.09; on X5 and haiku it
is a fraction of that. Still under **$0.15** for the whole session.

## Catalog re-probe sweeps (2026-12-09 and 2026-12-12)

| Sweep | Calls | Class | Notes |
|---|---|---|---|
| 2026-12-09, 80 ids × 1 call at cap 16 | 80 | billed | 43 answered 200; 6 newly servable; 2 excluded ids revived |
| 2026-12-12, 92 ids × 1 call at cap 16 | 92 | billed | catalog stable at 47; no new chat models; 404s for gpt-6.3-astra and friends |
| 2026-12-12, WAF follow-up: 3 controls + 2×3 suspects, 2 s gaps | 9 | mixed | see below |

Worst case for either sweep is 92 × 16 output tokens on `gpt-6-astra`
($50/1M out) ≈ **$0.07**; the real mix (mostly $0.5–$10/1M out models) is far
below that. Both sweeps stay **under $0.10 derived**.

### The 502s are per-upstream, not a WAF block (2026-12-12)

A 92-id sequential sweep returned Cloudflare HTML 502s (`Server error | WRITER`,
`server: cloudflare`, `cf-ray: …-FRA`) for `anthropic/claude-fable-5.2`,
`google/gemini-3.7-flash` and `google/gemini-3.8-flash`. A follow-up showed:

- controls `palmyra-x6`, `openai/gpt-6.2-sol` and `GET /models` → **200**;
- the three suspects retried 3× with 2 s gaps → **502 every time**;
- `gemini-3.7-flash` had answered 200 minutes earlier, then 502 again.

So the gateway was reachable and our key was not blocked: the failure is
specific to those upstream routes. Recorded as transient, catalog unchanged.
`openai/gpt-6.3-astra` (released upstream 2026-12-11) returned **404** for every
spelling and is tracked in `EXCLUDED_IDS`, not the catalog.

### The 92-id sweep tripped the WAF (2026-12-12, 10:08–10:15 UTC)

The 10:05 sweep was followed, two minutes later, by **71 × 403 `Request blocked |
WRITER`** on `google/gemini-4-carbon` in a live pi session
(`--Users-rarogcmex-projects-evolution-pars--`, session
`2026-12-10T03-10-00-285Z_01a25ded…`). Every block was the same Cloudflare WAF
page; the session's own retries kept re-entering it for seven minutes. At 10:19
the same id answered 200 again, so the block was transient.

What it is NOT: not size-based and not IP-level. During the same window a
plain `fetch` from the same IP answered 200 for `palmyra-x6` and
`google/gemini-4-carbon`, and 120 KB / 400 KB plain-text requests also answered
200. It tracks the session's own requests — content- or fingerprint-matched,
not a hard block on the key or the address. A clean session clears it.

Cause: a 92-request burst is a pattern the firewall rate-limits. Fix: sweep
gently. `npm run probe` (`scripts/probe-catalog.mjs`) spaces calls 750 ms apart,
keeps `max_tokens: 16`, retries a 5xx once after 5 s, and **aborts on a WAF
403** instead of pushing through it. The plugin's HTML rewrite now also describes
a 403 as a firewall block ("wait a minute; switching models does not help")
instead of the 5xx advice.

Cost of the incident: the sweep itself is the same < $0.10 derived as above;
the blocked session calls returned no usage, so they are not billed.
