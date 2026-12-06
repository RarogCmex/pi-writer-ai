/**
 * Writer (writer.com) model catalog, authored in the provider's own vocabulary.
 *
 * Everything below was established on 2026-12-06 against `api.writer.com` with
 * two organization keys. Provenance per row, because every number here is a
 * claim someone will later want to re-check:
 *
 *  - ids: the four ids that answered a real `/v1/chat/completions` call. The
 *    vendor's `GET /v1/models` lists exactly ONE of them (`writer-agent-llm`) —
 *    see discovery.ts for why the listing is not the catalog.
 *  - context windows and output caps: DOCUMENTED (dev.writer.com/home/models:
 *    X6 1M / 8192, X5 1M / 8192, X4 128k / 4096). NOT measured: the gateway's
 *    cap oracle is dead — `max_tokens: 99999999` is accepted with a normal
 *    completion instead of a 400 that names the ceiling, so the window cannot
 *    be bracketed for free. Treat these as vendor figures, not measurements.
 *  - prices: DOCUMENTED USD per 1M tokens (X6 $2.00/$8.00, X5 $0.60/$6.00,
 *    X4 $2.50/$10.00). The gateway reports `cost: null` in `usage`, so pi prices
 *    from this table; the README records the caveat.
 *  - `reasoning` / vision: MEASURED (behavioural readouts, research/raw/).
 *  - `cacheRead: 0`: no cache-hit price is published for this gateway and the
 *    `cached_tokens` counter has been 0 on every probe. Zero is the honest
 *    "not reported" value; see `NO_CACHE_PRICE_NOTE`.
 */

import type { ThinkingLevelMap } from "@earendil-works/pi-ai";

export const PROVIDER_ID = "writer";
export const DEFAULT_BASE_URL = "https://api.writer.com/v1";

/**
 * Where an organization key is minted and revoked. Writer keeps API keys under
 * the organization settings page; the console root is the stable anchor.
 */
export const API_KEYS_URL = "https://app.writer.com";

/** Documented USD prices, so the catalog reads as data instead of magic numbers. */
export interface UsdPrice {
  input: number;
  output: number;
  cacheRead: number;
}

/**
 * Thinking semantics, as a discriminated union rather than scattered booleans.
 *
 *  - `effort` — the gateway honours a top-level `reasoning_effort` string and
 *    there is no way to switch reasoning off (`thinking: {…}` is rejected with
 *    HTTP 422). `off` is therefore `null` (hidden from the picker) and the
 *    lowest reachable level is `minimal`.
 *  - `none` — the model never emits `reasoning_content` and `reasoning_tokens`
 *    stays 0 whatever is sent.
 */
export type ThinkingControl = { kind: "none" } | { kind: "effort"; levels: ThinkingLevelMap };

export interface CatalogEntry {
  id: string;
  name: string;
  contextWindow: number;
  maxTokens: number;
  input: ("text" | "image")[];
  thinking: ThinkingControl;
  usd: UsdPrice;
  /** One line the README model table reuses verbatim. */
  note: string;
}

/**
 * Palmyra X6 answers `reasoning_effort` observably: on an identical prompt,
 * `minimal` returned `reasoning_tokens: 1` and `high` returned `reasoning_tokens: 21`
 * (research/raw/probes.md, 2026-12-06). `xhigh` and `max` are accepted by the
 * gateway but produce no distinguishable budget in the probes, so they stay
 * unmapped: pi only offers a level whose map value is a string.
 */
const X6_EFFORT: ThinkingLevelMap = {
  off: null,
  minimal: "minimal",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: null,
  max: null,
};

export const CATALOG: CatalogEntry[] = [
  {
    id: "writer-agent-llm",
    name: "Palmyra X6 (WRITER Agent)",
    contextWindow: 1_000_000,
    maxTokens: 8_192,
    input: ["text"],
    thinking: { kind: "effort", levels: X6_EFFORT },
    usd: { input: 2.0, output: 8.0, cacheRead: 0 },
    note: "The only id GET /v1/models advertises. Text-only: a colour-control image probe answered wrong while Palmyra X6 answered right in the same session.",
  },
  {
    id: "palmyra-x6",
    name: "Palmyra X6",
    contextWindow: 1_000_000,
    maxTokens: 8_192,
    input: ["text", "image"],
    thinking: { kind: "effort", levels: X6_EFFORT },
    usd: { input: 2.0, output: 8.0, cacheRead: 0 },
    note: "Answers to its requested id (no reroute). Vision measured with a green-only control image.",
  },
  {
    id: "palmyra-x5",
    name: "Palmyra X5",
    contextWindow: 1_000_000,
    maxTokens: 8_192,
    input: ["text", "image"],
    thinking: { kind: "none" },
    usd: { input: 0.6, output: 6.0, cacheRead: 0 },
    note: "Echoes as `writer/palmyra-x5`. No visible reasoning. Vision measured; rejects max_tokens < 16 with a 400.",
  },
  {
    id: "palmyra-x4",
    name: "Palmyra X4",
    contextWindow: 128_000,
    maxTokens: 4_096,
    input: ["text"],
    thinking: { kind: "none" },
    usd: { input: 2.5, output: 10.0, cacheRead: 0 },
    note: "Echoes as `writer/palmyra-x4`. Text-only: an image part is rejected upstream_4xx.",
  },
];

/**
 * Ids the provider serves that this plugin deliberately does not register.
 * Kept as data (not a comment) so the discovery overlay can recognise an id it
 * has already decided about and refuse to re-add it.
 */
export const EXCLUDED_IDS: ReadonlySet<string> = new Set<string>([
  // No non-chat ids exist on this account (GET /v1/embeddings → 404 as of
  // 2026-12-06). The set exists so a future embed/rerank id cannot slip in
  // through the live overlay without an explicit decision here.
]);

/** Why `cacheRead` is 0 across the catalog. Reused by the README and by a test. */
export const NO_CACHE_PRICE_NOTE =
  "Writer publishes no cache-hit price for this gateway and every probe reported " +
  "`cached_tokens: 0`. `cacheRead` is 0 so cached input, if it ever happens, is " +
  "under-reported rather than invented.";

/** Documented-vs-measured disclaimer, quoted by the README model table. */
export const WINDOW_PROVENANCE_NOTE =
  "Context windows and output caps are the vendor's documented figures (dev.writer.com/home/models, read 2026-12-06). " +
  "They are unmeasured: the gateway accepts `max_tokens: 99999999` instead of rejecting it with a ceiling, " +
  "so the cap oracle is dead and a window probe would have to be billed.";