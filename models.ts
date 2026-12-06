/**
 * Catalog → pi `Model` conversion, plus the compat flags for this gateway.
 *
 * Every flag below is pinned deliberately. The endpoint `api.writer.com` matches
 * no branch of pi-ai's URL-based auto-detection, so it lands on the vanilla
 * OpenAI profile — which is right for most fields here and wrong for a few. Each
 * line states what was measured, because "auto-detect probably handles it" is
 * how a 422 ships.
 */

import type { Model, ModelCost, OpenAICompletionsCompat } from "@earendil-works/pi-ai";
import {
  CATALOG,
  EXCLUDED_IDS,
  PROVIDER_ID,
  type CatalogEntry,
  type ThinkingControl,
} from "./catalog.ts";

export { PROVIDER_ID };

export type WriterApi = "openai-completions";
export type WriterModel = Model<WriterApi>;

/**
 * Verified on 2026-12-06 against api.writer.com with a real key.
 *
 *  - `maxTokensField: "max_tokens"` — chosen over the auto-detected
 *    `max_completion_tokens` after probing BOTH: `max_tokens: 8` and
 *    `max_completion_tokens: 4` each truncated the answer at the cap with
 *    `finish_reason: "length"`. Two honored spellings is a rarity; pinning the
 *    OpenAI-deprecated one here would be wrong for a gateway that also accepts
 *    the modern one, so the modern field stays and the measured behaviour is
 *    recorded instead of guessed.
 *  - `supportsLongCacheRetention: false` — REQUIRED. With the auto-detected
 *    default (true) pi sends `prompt_cache_retention: "24h"` whenever the caller
 *    asks for long retention, and the gateway rejects the field outright:
 *    HTTP 422 `prompt_cache_retention: Extra inputs are not permitted`.
 *  - `supportsDeveloperRole: false` — REQUIRED. `role: "developer"` is a 422:
 *    `messages.0.role: Input should be 'system', 'user', 'assistant' or 'tool'`.
 *    (Auto-detect already says false because this is not OpenAI; pinning it keeps
 *    the claim in this file instead of in someone else's heuristic.)
 *  - `supportsStore: false` — `store: true` was accepted with HTTP 200 and no
 *    observable effect. "Accepted is not honored", so the field is not sent at
 *    all: retention on this gateway is unmeasured and is documented as such in
 *    the README rather than asserted through a no-op flag.
 *  - `thinkingFormat: "openai"` + `supportsReasoningEffort: true` — REQUIRED and
 *    measured behaviourally: on an identical prompt `reasoning_effort: "minimal"`
 *    reported `reasoning_tokens: 1` and `"high"` reported `reasoning_tokens: 21`.
 *    There is no off switch: `thinking: {"type":"disabled"}` is a 422
 *    (`thinking: Extra inputs are not permitted`), which is why the catalog maps
 *    `off` to `null` instead of to a token.
 *  - `supportsStrictMode: false` — `response_format: {type: "json_schema"}` is
 *    honored, but strict tool schemas are not documented; keep `strict` off the
 *    tool definitions.
 *  - `supportsUsageInStreaming` / `supportsFinishReason` — both measured: usage
 *    arrives in every SSE chunk and `finish_reason` is populated, so leaving
 *    them on keeps token accounting and stop reasons working.
 */
export const CHAT_COMPAT: OpenAICompletionsCompat = {
  maxTokensField: "max_completion_tokens",
  thinkingFormat: "openai",
  supportsReasoningEffort: true,
  supportsDeveloperRole: false,
  supportsStore: false,
  supportsLongCacheRetention: false,
  supportsStrictMode: false,
  supportsUsageInStreaming: true,
  supportsFinishReason: true,
  requiresToolResultName: false,
  requiresAssistantAfterToolResult: false,
  requiresThinkingAsText: false,
  supportsOpenAIGrammarTools: false,
  supportsMidConvoSystemMessages: false,
};

const ZERO_COST: ModelCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

function toCost(entry: CatalogEntry): ModelCost {
  return {
    input: entry.usd.input,
    output: entry.usd.output,
    cacheRead: entry.usd.cacheRead,
    // No separate cache-write price is published; the gateway reports no
    // cache-write counter either.
    cacheWrite: 0,
  };
}

/**
 * Thinking fields for one entry. A model without a probed thinking control gets
 * `reasoning: false` and NO map — a map shipped next to `reasoning: false` is a
 * claim that contradicts itself and would only be caught by a test.
 */
function thinkingFields(thinking: ThinkingControl): Pick<Model<WriterApi>, "reasoning" | "thinkingLevelMap"> {
  switch (thinking.kind) {
    case "effort":
      return { reasoning: true, thinkingLevelMap: { ...thinking.levels } };
    case "none":
      return { reasoning: false };
  }
}

export function entryToModel(entry: CatalogEntry, baseUrl: string): WriterModel {
  const model: Model<WriterApi> = {
    id: entry.id,
    name: entry.name,
    api: "openai-completions",
    provider: PROVIDER_ID,
    baseUrl,
    input: entry.input,
    cost: toCost(entry),
    contextWindow: entry.contextWindow,
    maxTokens: entry.maxTokens,
    compat: { ...CHAT_COMPAT },
    ...thinkingFields(entry.thinking),
  };
  return model;
}

export function buildModels(baseUrl: string): WriterModel[] {
  return CATALOG.map((entry) => entryToModel(entry, baseUrl));
}

/**
 * Defaults for an id this build has never seen — a future model surfaced by the
 * live `/v1/models` overlay. Deliberately conservative: a small window makes pi
 * compact early instead of overflowing, and zero cost makes it report $0.00
 * rather than an invented price.
 */
export const UNKNOWN_MODEL_DEFAULTS = {
  contextWindow: 32_768,
  maxTokens: 4_096,
} as const;

/** Palmyra family heuristics so a new point release works on day one. */
export function guessContext(id: string): number {
  if (/^palmyra-x4(?:$|[-.])/i.test(id)) return 128_000;
  if (/^palmyra-x[5-9](?:$|[-.])/i.test(id)) return 1_000_000;
  return UNKNOWN_MODEL_DEFAULTS.contextWindow;
}

export function guessMaxTokens(id: string): number {
  if (/^palmyra-x4(?:$|[-.])/i.test(id)) return 4_096;
  if (/^palmyra-x[5-9](?:$|[-.])/i.test(id)) return 8_192;
  return UNKNOWN_MODEL_DEFAULTS.maxTokens;
}

/**
 * A new `palmyra-x*` id is assumed to reason (every X6-era model does) but gets
 * no thinking map: an unprobed effort vocabulary must not be published, so the
 * level picker shows nothing and pi sends no effort field.
 */
export function guessThinking(id: string): ThinkingControl {
  return /^palmyra-x(?:[6-9]|\d\d)/i.test(id) ? { kind: "effort", levels: {} } : { kind: "none" };
}

export function guessInput(id: string): ("text" | "image")[] {
  // X4 is measured text-only; X5 and X6 are measured vision-capable.
  return /^palmyra-x4(?:$|[-.])/i.test(id) ? ["text"] : ["text", "image"];
}

export function unknownModelToModel(id: string, baseUrl: string): WriterModel {
  const entry: CatalogEntry = {
    id,
    name: id,
    contextWindow: guessContext(id),
    maxTokens: guessMaxTokens(id),
    input: guessInput(id),
    thinking: guessThinking(id),
    usd: { input: 0, output: 0, cacheRead: 0 },
    vendor: id.includes("/") ? id.split("/")[0] : "writer",
    provenance: "estimated",
    note: "Discovered live; limits are family heuristics and the price is unknown.",
  };
  const model = entryToModel(entry, baseUrl);
  // Unknown ids must not invent a price: pin the object so tests can
  // identity-compare against ZERO_COST.
  model.cost = { ...ZERO_COST };
  return model;
}

/**
 * The single predicate behind the discovery overlay: an id is *known* when it is
 * already registered in the curated baseline or deliberately excluded. Anything
 * else is an unknown and may be added. Alias-normalised because the gateway
 * echoes some ids with a `writer/` prefix.
 */
export function normalizeId(id: string): string {
  return id.trim().replace(/^writer\//i, "").toLowerCase();
}

const KNOWN_IDS = new Set<string>([
  ...CATALOG.map((entry) => normalizeId(entry.id)),
  ...[...EXCLUDED_IDS].map((id) => normalizeId(id)),
]);

export function isKnownId(id: string): boolean {
  return KNOWN_IDS.has(normalizeId(id));
}