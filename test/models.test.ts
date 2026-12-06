import test from "node:test";
import assert from "node:assert/strict";

import {
  buildModels,
  CHAT_COMPAT,
  entryToModel,
  guessContext,
  guessInput,
  guessMaxTokens,
  guessThinking,
  isKnownId,
  normalizeId,
  unknownModelToModel,
  UNKNOWN_MODEL_DEFAULTS,
} from "../models.ts";
import { CATALOG, DEFAULT_BASE_URL, PROVIDER_ID } from "../catalog.ts";

const X6 = CATALOG.find((entry) => entry.id === "palmyra-x6")!;

test("compat pins every field this gateway measured", () => {
  // Each assertion is a probe result, not a preference. See models.ts header.
  assert.equal(CHAT_COMPAT.maxTokensField, "max_completion_tokens");
  assert.equal(CHAT_COMPAT.supportsReasoningEffort, true);
  assert.equal(CHAT_COMPAT.thinkingFormat, "openai");
  assert.equal(CHAT_COMPAT.supportsDeveloperRole, false);
  assert.equal(CHAT_COMPAT.supportsStore, false);
  assert.equal(CHAT_COMPAT.supportsLongCacheRetention, false);
  assert.equal(CHAT_COMPAT.supportsStrictMode, false);
  assert.equal(CHAT_COMPAT.supportsUsageInStreaming, true);
  assert.equal(CHAT_COMPAT.supportsFinishReason, true);
});

test("a reasoning entry carries a map; a non-reasoning entry carries none", () => {
  const reasoning = entryToModel(X6, DEFAULT_BASE_URL);
  assert.equal(reasoning.reasoning, true);
  assert.equal(reasoning.thinkingLevelMap?.off, null);
  assert.equal(reasoning.thinkingLevelMap?.high, "high");

  const plain = entryToModel(CATALOG.find((entry) => entry.id === "palmyra-x5")!, DEFAULT_BASE_URL);
  assert.equal(plain.reasoning, false);
  assert.equal(plain.thinkingLevelMap, undefined, "a map next to reasoning:false is self-contradictory");
});

test("every model gets its own compat object (no shared mutation)", () => {
  const models = buildModels(DEFAULT_BASE_URL);
  const first = models[0].compat!;
  const second = models[1].compat!;
  assert.notEqual(first, second);
  first.supportsStore = true;
  assert.equal(second.supportsStore, false);
});

test("model ids and display names survive conversion", () => {
  for (const model of buildModels(DEFAULT_BASE_URL)) {
    assert.equal(model.provider, PROVIDER_ID);
    assert.equal(model.name.length > 0, true);
  }
});

test("family heuristics for an unseen palmyra id", () => {
  assert.equal(guessContext("palmyra-x7"), 1_000_000);
  assert.equal(guessMaxTokens("palmyra-x7"), 8_192);
  assert.equal(guessContext("palmyra-x4-turbo"), 128_000);
  assert.equal(guessMaxTokens("palmyra-x4-turbo"), 4_096);
  assert.equal(guessContext("something-else"), UNKNOWN_MODEL_DEFAULTS.contextWindow);
  assert.equal(guessMaxTokens("something-else"), UNKNOWN_MODEL_DEFAULTS.maxTokens);
});

test("unseen ids assume vision except the X4 family, and no effort vocabulary", () => {
  assert.deepEqual(guessInput("palmyra-x6-mini"), ["text", "image"]);
  assert.deepEqual(guessInput("palmyra-x4-mini"), ["text"]);
  assert.equal(guessThinking("palmyra-zeta").kind, "none");

  // A new palmyra-xN id is assumed to reason, but with an EMPTY map: an unprobed
  // effort vocabulary must not reach the picker, and `off` is not mapped to a
  // string because this gateway has no working off switch.
  const thinking = guessThinking("palmyra-x7");
  assert.equal(thinking.kind, "effort");
  if (thinking.kind === "effort") assert.deepEqual(thinking.levels, {});
});

test("an unknown model publishes zero cost and conservative limits", () => {
  const model = unknownModelToModel("mystery-model", DEFAULT_BASE_URL);
  assert.deepEqual(model.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  assert.equal(model.contextWindow, UNKNOWN_MODEL_DEFAULTS.contextWindow);
  assert.equal(model.maxTokens, UNKNOWN_MODEL_DEFAULTS.maxTokens);
  assert.equal(model.reasoning, false);
});

test("known-id predicate covers the baseline, the exclusions, and the writer/ alias", () => {
  for (const entry of CATALOG) assert.equal(isKnownId(entry.id), true, entry.id);
  assert.equal(isKnownId("writer/palmyra-x5"), true);
  assert.equal(isKnownId("Writer/Palmyra-X6"), true);
  assert.equal(isKnownId("palmyra-x9"), false);
  assert.equal(normalizeId("  writer/Palmyra-X5 "), "palmyra-x5");
});