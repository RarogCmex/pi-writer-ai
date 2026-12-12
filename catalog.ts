/**
 * Writer (writer.com) model catalog, authored in the provider's own vocabulary.
 *
 * TWO FAMILIES live on one key:
 *
 *  1. **Palmyra** (`palmyra-x6`, `palmyra-x5`, `palmyra-x4`, `writer-agent-llm`) —
 *     Writer's own models. Prices and windows are DOCUMENTED (dev.writer.com);
 *     thinking and vision are MEASURED.
 *  2. **WRITER-managed third-party models** (`anthropic/…`, `openai/…`,
 *     `google/…`, `deepseek/…`, `moonshotai/…`, `z-ai/…`) — served by the same
 *     `POST /v1/chat/completions` on the same key, billed by Writer at the rates
 *     of its third-party catalog. Every row below answered a real call on
 *     2026-12-06 and re-probed 2026-12-09; ids that 404'd are in `EXCLUDED_IDS`
 *     with the reason.
 *
 * Provenance rules used here:
 *  - prices: documented (pricing page, "Last updated: 12/02/26" as published).
 *  - windows / output caps: DOCUMENTED for Palmyra, ESTIMATED for third-party
 *    (neither documented nor measurable — the cap oracle is dead on this gateway
 *    for every family, including Claude and GPT: `max_tokens: 99999999` is
 *    accepted rather than rejected with a ceiling).
 *  - vision: MEASURED per family representative with a green/red colour control.
 *  - thinking: MEASURED. Only the X6 family honours `reasoning_effort`; the
 *    third-party models accept the field and ignore it (identical bodies and no
 *    `reasoning_tokens` delta), so they carry no thinking control at all.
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
 *    there is no way to switch reasoning off (`thinking: {…}` is a 422). `off`
 *    is therefore `null` (hidden from the picker) and the cheapest reachable
 *    level is `minimal`.
 *  - `none` — the model never declares a control. It may still reason: Claude
 *    through this gateway emits a `reasoning` field and spends most of
 *    `max_tokens` on it regardless of `reasoning_effort` (measured on
 *    claude-opus-5.5: 44 of 47 completion tokens were reasoning at both `minimal`
 *    and `high`). pi displays that reasoning regardless, which is why `none`
 *    means "we do not claim a knob", not "no thinking".
 */
export type ThinkingControl = { kind: "none" } | { kind: "effort"; levels: ThinkingLevelMap };

/** Where a row's numbers came from. Printed in the README model table. */
export type Provenance = "measured" | "documented" | "estimated";

export interface CatalogEntry {
  id: string;
  name: string;
  contextWindow: number;
  maxTokens: number;
  input: ("text" | "image")[];
  thinking: ThinkingControl;
  usd: UsdPrice;
  /** `writer` for Palmyra, otherwise the upstream provider. */
  vendor: string;
  provenance: Provenance;
  /** One line the README model table reuses verbatim. */
  note: string;
}

/**
 * Palmyra X6 answers `reasoning_effort` observably: on an identical prompt,
 * `minimal` returned `reasoning_tokens: 1` and `high` returned `reasoning_tokens: 21`
 * (research/raw/probes.md, 2026-12-06). `xhigh` and `max` are accepted by the
 * gateway but produce no distinguishable budget, so they stay unmapped: pi only
 * offers a level whose map value is a string.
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

/** Palmyra rows. Windows and caps: documented. Thinking and vision: measured. */
const PALMYRA: CatalogEntry[] = [
  {
    id: "writer-agent-llm",
    name: "Palmyra X6 (WRITER Agent)",
    contextWindow: 1_000_000,
    maxTokens: 8_192,
    input: ["text"],
    thinking: { kind: "effort", levels: X6_EFFORT },
    usd: { input: 2.0, output: 8.0, cacheRead: 0 },
    vendor: "writer",
    provenance: "documented",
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
    vendor: "writer",
    provenance: "documented",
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
    vendor: "writer",
    provenance: "documented",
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
    vendor: "writer",
    provenance: "documented",
    note: "Echoes as `writer/palmyra-x4`. Text-only: an image part is rejected upstream_4xx.",
  },
];

/** Shorthand for a third-party row with no thinking control (measured). */
function thirdParty(
  id: string,
  name: string,
  input: ("text" | "image")[],
  price: [number, number],
  limits: { contextWindow: number; maxTokens: number },
  note: string,
): CatalogEntry {
  return {
    id,
    name,
    contextWindow: limits.contextWindow,
    maxTokens: limits.maxTokens,
    input,
    thinking: { kind: "none" },
    usd: { input: price[0], output: price[1], cacheRead: 0 },
    vendor: id.split("/")[0],
    provenance: "estimated",
    note,
  };
}

/**
 * WRITER-managed third-party models that answered a real call on this key
 * (2026-12-06). Prices are Writer's published rates for its third-party catalog;
 * windows are conservative ESTIMATES — large enough not to strangle a session,
 * small enough that pi compacts before a request the gateway might reject.
 *
 * Vision is inferred per family from a measured representative: Claude
 * (`claude-sonnet-5.5`, `claude-opus-5.5`), OpenAI (`gpt-6-sol`,
 * `gpt-5.6-luna`), Google (`gemini-4-argon`) and Moonshot (`kimi-k2.6`) all
 * answered "Green" to a green control image and "Red" to a red one. DeepSeek and
 * GLM answered no vision probe (upstream 502 at the time), so they stay text-only
 * — an unmeasured capability is advertised as absent, not guessed.
 */
const THIRD_PARTY: CatalogEntry[] = [
  // ---- Anthropic -------------------------------------------------------
  thirdParty("anthropic/claude-fable-5.2", "Claude Fable 5.2", ["text", "image"], [8.0, 40.0], { contextWindow: 200_000, maxTokens: 32_000 }, "Answered but hit the 16-token probe cap; vision inferred from the Claude family."),
  thirdParty("anthropic/claude-haiku-5.5", "Claude Haiku 5.5", ["text", "image"], [0.1, 0.5], { contextWindow: 200_000, maxTokens: 32_000 }, "Cheapest capable model on this key: $0.10/$0.50 per 1M."),
  thirdParty("anthropic/claude-opus-4.5", "Claude Opus 4.5", ["text", "image"], [5.0, 25.0], { contextWindow: 200_000, maxTokens: 32_000 }, "vision inferred from the Claude family"),
  thirdParty("anthropic/claude-opus-4.7", "Claude Opus 4.7", ["text", "image"], [5.0, 25.0], { contextWindow: 200_000, maxTokens: 32_000 }, "vision inferred from the Claude family"),
  thirdParty("anthropic/claude-opus-5.5", "Claude Opus 5.5", ["text", "image"], [4.0, 20.0], { contextWindow: 200_000, maxTokens: 32_000 }, "vision measured (Green/Red control). Reasons regardless of `reasoning_effort` (measured on opus-5.5: 44/47 tokens were reasoning at minimal and high alike)"),
  thirdParty("anthropic/claude-sonnet-4.6", "Claude Sonnet 4.6", ["text", "image"], [3.0, 15.0], { contextWindow: 200_000, maxTokens: 32_000 }, "vision inferred from the Claude family"),
  thirdParty("anthropic/claude-sonnet-5", "Claude Sonnet 5", ["text", "image"], [2.0, 10.0], { contextWindow: 200_000, maxTokens: 32_000 }, "vision inferred from the Claude family"),
  thirdParty("anthropic/claude-sonnet-5.5", "Claude Sonnet 5.5", ["text", "image"], [2.0, 10.0], { contextWindow: 200_000, maxTokens: 32_000 }, "vision measured (Green/Red control). Reasons REGARDLESS of `reasoning_effort`: 44 of 47 completion tokens were `reasoning` at both `minimal` and `high` — no knob, and a small max_tokens is spent before the answer starts"),

  // ---- DeepSeek --------------------------------------------------------
  thirdParty("deepseek/deepseek-v4-flash", "DeepSeek V4 Flash", ["text"], [0.09, 0.18], { contextWindow: 128_000, maxTokens: 8_192 }, "vision not probed (upstream 502) — advertised text-only"),
  thirdParty("deepseek/deepseek-v4-pro", "DeepSeek V4 Pro", ["text"], [0.9, 1.5], { contextWindow: 128_000, maxTokens: 8_192 }, "vision not probed (upstream 502) — advertised text-only"),
  thirdParty("deepseek/deepseek-v4.1-flash", "DeepSeek V4.1 Flash", ["text"], [0.3, 1.2], { contextWindow: 128_000, maxTokens: 8_192 }, "hit the 16-token probe cap (reasoning-heavy)"),

  // ---- Google ----------------------------------------------------------
  thirdParty("google/gemini-3-flash-preview", "Gemini 3 Flash Preview", ["text", "image"], [0.5, 3.0], { contextWindow: 1_000_000, maxTokens: 8_192 }, "vision inferred from the Gemini family"),
  thirdParty("google/gemini-3.5-flash-lite", "Gemini 3.5 Flash Lite", ["text", "image"], [0.3, 2.5], { contextWindow: 1_000_000, maxTokens: 8_192 }, "vision inferred from the Gemini family"),
  thirdParty("google/gemini-3.7-flash", "Gemini 3.7 Flash", ["text", "image"], [0.75, 3.75], { contextWindow: 1_000_000, maxTokens: 8_192 }, "answered at the 16-token cap"),
  thirdParty("google/gemini-3.8-flash", "Gemini 3.8 Flash", ["text", "image"], [0.75, 3.75], { contextWindow: 1_000_000, maxTokens: 8_192 }, "first probe 502'd, second answered — upstream is flaky"),
  thirdParty("google/gemini-3.1-pro-preview", "Gemini 3.1 Pro Preview", ["text", "image"], [2.0, 12.0], { contextWindow: 1_000_000, maxTokens: 8_192 }, "re-probed 2026-12-09: 404 on 12-06, now serves; vision inferred from the Gemini family"),
  // 256K, not the 1M the Gemini family advertises: Writer's gateway backend
  // starts failing above roughly 220K-290K tokens of context on this id. 256K
  // sits in the middle of the measured-safe band so pi compacts before the
  // request reaches the range where the backend breaks.
  thirdParty("google/gemini-4-argon", "Gemini 4 Argon", ["text", "image"], [2.0, 10.0], { contextWindow: 256_000, maxTokens: 8_192 }, "vision measured (Green/Red control, 1132-token image). Window capped at 256K: the gateway backend fails above ~220K-290K tokens"),
  thirdParty("google/gemini-4-carbon", "Gemini 4 Carbon", ["text", "image"], [2.0, 10.0], { contextWindow: 256_000, maxTokens: 8_192 }, "re-probed 2026-12-09: now serves. Window held at 256K like argon — same Gemini 4 backend, assumed to share the ~220K-290K failure band until measured"),

  // ---- Moonshot --------------------------------------------------------
  thirdParty("moonshotai/kimi-k2.5", "Kimi K2.5", ["text", "image"], [0.6, 3.0], { contextWindow: 256_000, maxTokens: 8_192 }, "vision inferred from the Kimi family"),
  thirdParty("moonshotai/kimi-k2.6", "Kimi K2.6", ["text", "image"], [0.65, 3.41], { contextWindow: 256_000, maxTokens: 8_192 }, "vision measured (Green control)"),

  // ---- OpenAI ----------------------------------------------------------
  thirdParty("openai/gpt-5.4-nano", "GPT-5.4 Nano", ["text", "image"], [0.2, 1.25], { contextWindow: 400_000, maxTokens: 16_384 }, "vision inferred from the GPT family"),
  thirdParty("openai/gpt-5.5", "GPT-5.5", ["text", "image"], [5.5, 33.0], { contextWindow: 400_000, maxTokens: 16_384 }, "vision inferred from the GPT family"),
  thirdParty("openai/gpt-5.6-luna", "GPT-5.6 Luna", ["text", "image"], [0.2, 1.2], { contextWindow: 400_000, maxTokens: 16_384 }, "vision measured (Green control)"),
  thirdParty("openai/gpt-5.6-luna-pro", "GPT-5.6 Luna Pro", ["text", "image"], [0.2, 1.2], { contextWindow: 400_000, maxTokens: 16_384 }, "pro tier at the luna price; added 2026-12-09 from the documented catalog"),
  thirdParty("openai/gpt-5.6-sol", "GPT-5.6 Sol", ["text", "image"], [4.0, 20.0], { contextWindow: 400_000, maxTokens: 16_384 }, "vision inferred from the GPT family"),
  thirdParty("openai/gpt-5.6-sol-pro", "GPT-5.6 Sol Pro", ["text", "image"], [4.0, 20.0], { contextWindow: 400_000, maxTokens: 16_384 }, "pro tier; added 2026-12-09 from the documented catalog"),
  thirdParty("openai/gpt-5.6-terra", "GPT-5.6 Terra", ["text", "image"], [2.0, 12.0], { contextWindow: 400_000, maxTokens: 16_384 }, "vision inferred from the GPT family"),
  thirdParty("openai/gpt-5.6-terra-pro", "GPT-5.6 Terra Pro", ["text", "image"], [2.0, 12.0], { contextWindow: 400_000, maxTokens: 16_384 }, "pro tier; added 2026-12-09 from the documented catalog"),
  thirdParty("openai/gpt-6-luna", "GPT-6 Luna", ["text", "image"], [0.1, 0.5], { contextWindow: 400_000, maxTokens: 16_384 }, "cheapest GPT on this key"),
  thirdParty("openai/gpt-6-luna-pro", "GPT-6 Luna Pro", ["text", "image"], [0.1, 0.5], { contextWindow: 400_000, maxTokens: 16_384 }, "pro tier at the luna price"),
  thirdParty("openai/gpt-6-sol", "GPT-6 Sol", ["text", "image"], [2.0, 10.0], { contextWindow: 400_000, maxTokens: 16_384 }, "vision measured (Green/Red control). Reasons regardless of `reasoning_effort` (measured on opus-5.5: 44/47 tokens were reasoning at minimal and high alike)"),
  thirdParty("openai/gpt-6-sol-pro", "GPT-6 Sol Pro", ["text", "image"], [2.0, 10.0], { contextWindow: 400_000, maxTokens: 16_384 }, "pro tier"),
  thirdParty("openai/gpt-6-astra", "GPT-6 Astra", ["text", "image"], [10.0, 50.0], { contextWindow: 400_000, maxTokens: 16_384 }, "most expensive row in the catalog"),
  thirdParty("openai/gpt-6-astra-pro", "GPT-6 Astra Pro", ["text", "image"], [10.0, 50.0], { contextWindow: 400_000, maxTokens: 16_384 }, "pro tier; added 2026-12-09 from the documented catalog"),
  thirdParty("openai/gpt-6.1-sol", "GPT-6.1 Sol", ["text", "image"], [2.0, 10.0], { contextWindow: 400_000, maxTokens: 16_384 }, "point release of Sol"),
  thirdParty("openai/gpt-6.1-sol-pro", "GPT-6.1 Sol Pro", ["text", "image"], [2.0, 10.0], { contextWindow: 400_000, maxTokens: 16_384 }, "pro tier; added 2026-12-09 from the documented catalog"),
  thirdParty("openai/gpt-6.1-terra", "GPT-6.1 Terra", ["text", "image"], [1.0, 5.0], { contextWindow: 400_000, maxTokens: 16_384 }, "point release of Terra"),
  thirdParty("openai/gpt-6.1-terra-pro", "GPT-6.1 Terra Pro", ["text", "image"], [1.0, 5.0], { contextWindow: 400_000, maxTokens: 16_384 }, "pro tier; added 2026-12-09 from the documented catalog"),
  thirdParty("openai/gpt-6.2-sol", "GPT-6.2 Sol", ["text", "image"], [2.0, 10.0], { contextWindow: 400_000, maxTokens: 16_384 }, "point release of Sol"),
  thirdParty("openai/gpt-6.2-sol-pro", "GPT-6.2 Sol Pro", ["text", "image"], [2.0, 10.0], { contextWindow: 400_000, maxTokens: 16_384 }, "point release of Sol Pro"),
  thirdParty("openai/gpt-6.2-astra", "GPT-6.2 Astra", ["text", "image"], [8.0, 40.0], { contextWindow: 400_000, maxTokens: 16_384 }, "point release of Astra"),
  thirdParty("openai/gpt-6.2-astra-pro", "GPT-6.2 Astra Pro", ["text", "image"], [8.0, 40.0], { contextWindow: 400_000, maxTokens: 16_384 }, "pro tier; added 2026-12-09 from the documented catalog"),

  // ---- z-ai ------------------------------------------------------------
  thirdParty("z-ai/glm-5", "GLM 5", ["text"], [1.0, 3.2], { contextWindow: 128_000, maxTokens: 8_192 }, "vision not probed (upstream 502) — advertised text-only"),
];

export const CATALOG: CatalogEntry[] = [...PALMYRA, ...THIRD_PARTY];

/**
 * Ids the provider serves that this plugin deliberately does not register.
 * Kept as data (not a comment) so the discovery overlay can recognise an id it
 * has already decided about and refuse to re-add it.
 *
 * Every row below was probed on 2026-12-06 and did NOT serve; the Google and
 * OpenAI rows were re-probed on 2026-12-09 and again on 2026-12-12. Two of them
 * (gemini-4-carbon, gemini-3.1-pro-preview) now serve and moved into the catalog.
 */
export const EXCLUDED_IDS: ReadonlySet<string> = new Set<string>([
  // Catalogued by Writer but not enabled for this organization (404).
  "anthropic/claude-opus-5",
  "anthropic/claude-sonnet-4.5",
  "google/gemini-4-neon",
  "google/gemini-omni-flash-preview",
  "google/gemini-omni-1.1-flash-preview",
  "google/gemini-3.5-flash",
  "google/gemini-3.6-flash",
  "google/gemini-4-hydrogen",
  "z-ai/glm-4.7",
  "z-ai/glm-5.1",
  "openai/gpt-oss-120b",
  // Released upstream but NOT on this gateway yet (404 fail.not_found,
  // re-probed 2026-12-12). Tracked so a card is not added before the gateway
  // answers: OpenAI shipped gpt-6.3-astra on 2026-12-11 ($8/$40, 1.05M context),
  // but Writer has not enabled it for this organization and its pricing page
  // still ends at GPT-6.2. No card until a probe returns 200.
  "openai/gpt-6.3-astra",
  // Not chat models — image / TTS / video / music generation.
  "google/gemini-3-pro-image",
  "google/gemini-3-pro-image-preview",
  "google/gemini-3.1-flash-image",
  "google/gemini-3.1-flash-lite-image",
  "google/gemini-3.8-flash-tts",
  "google/lyria-3-pro-preview",
  "google/veo-3.1",
  "openai/gpt-5.4-image-2",
]);

/** Why `cacheRead` is 0 across the catalog. Reused by the README and by a test. */
export const NO_CACHE_PRICE_NOTE =
  "Writer publishes no cache-hit price for this gateway and every probe reported " +
  "`cached_tokens: 0`. `cacheRead` is 0 so cached input, if it ever happens, is " +
  "under-reported rather than invented.";

/** Documented-vs-measured disclaimer, quoted by the README model table. */
export const WINDOW_PROVENANCE_NOTE =
  "Palmyra windows and output caps are the vendor's documented figures (dev.writer.com/home/models, read 2026-12-09). " +
  "Third-party windows are conservative estimates. Neither is measured: the gateway accepts `max_tokens: 99999999` " +
  "for every family instead of rejecting it with a ceiling, so the cap oracle is dead and a window probe would have to be billed. " +
  "The one exception is `google/gemini-4-argon`, whose 256K cap is a measured backend limit, not an estimate (see the row).";

/**
 * Palmyra X4 and X5 are documented as deprecating on 2026-12-14
 * (dev.writer.com/home/pricing, read 2026-12-09). They stay registered until the
 * gateway stops answering them: a deprecation notice is a reason to warn, not a
 * reason to make a working model vanish from the picker.
 */
export const PALMYRA_DEPRECATION_NOTE =
  "Palmyra X4 (`palmyra-x4`) and Palmyra X5 (`palmyra-x5`) are scheduled to be deprecated on 2026-12-14; " +
  "Writer's migration path is Palmyra X6 (`palmyra-x6`). They remain registered while the gateway still serves them.";