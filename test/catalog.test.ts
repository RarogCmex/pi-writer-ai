import test from "node:test";
import assert from "node:assert/strict";

import {
  CATALOG,
  DEFAULT_BASE_URL,
  EXCLUDED_IDS,
  NO_CACHE_PRICE_NOTE,
  PROVIDER_ID,
  WINDOW_PROVENANCE_NOTE,
} from "../catalog.ts";
import { buildModels, normalizeId, UNKNOWN_MODEL_DEFAULTS } from "../models.ts";

test("catalog ids are unique and well-shaped", () => {
  const ids = CATALOG.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    assert.match(id, /^[a-z0-9][a-z0-9.\/-]*$/, `id shape: ${id}`);
    assert.equal(normalizeId(id), id, `ids are stored alias-normalised: ${id}`);
  }
});

test("the four measured Palmyra ids are always present", () => {
  // Anything that generates on this account must be registered; anything that
  // does not must not be. This is the invariant a careless edit breaks.
  const ids = new Set(CATALOG.map((entry) => entry.id));
  for (const id of ["palmyra-x4", "palmyra-x5", "palmyra-x6", "writer-agent-llm"]) {
    assert.equal(ids.has(id), true, `missing Palmyra id: ${id}`);
  }
});

test("third-party rows carry a vendor prefix and stay out of the Palmyra set", () => {
  for (const entry of CATALOG) {
    if (entry.vendor === "writer") continue;
    assert.match(entry.id, /^[a-z0-9-]+\/[a-z0-9.-]+$/, `third-party id shape: ${entry.id}`);
    assert.equal(entry.id.split("/")[0], entry.vendor, `vendor mismatch: ${entry.id}`);
    assert.equal(entry.provenance, "estimated", `third-party windows are estimates: ${entry.id}`);
  }
});

test("every third-party row costs real money (no invented free tiers)", () => {
  for (const entry of CATALOG) {
    if (entry.vendor === "writer") continue;
    assert.ok(entry.usd.input > 0 && entry.usd.output > 0, `${entry.id}: unpriced`);
  }
});

test("no excluded id is also registered", () => {
  for (const id of EXCLUDED_IDS) {
    assert.equal(
      CATALOG.some((entry) => normalizeId(entry.id) === normalizeId(id)),
      false,
      `excluded id is registered: ${id}`,
    );
  }
});

test("context window is never smaller than the output cap", () => {
  for (const entry of CATALOG) {
    assert.ok(
      entry.contextWindow >= entry.maxTokens,
      `${entry.id}: ${entry.contextWindow} < ${entry.maxTokens}`,
    );
  }
});

test("gemini-4-argon stays inside the gateway's measured-safe context band", () => {
  // Writer's backend starts failing above ~220K-290K tokens on this id. The
  // window is pinned in that band on purpose; raising it back to the 1M the
  // Gemini family advertises re-breaks the gateway, so a test guards it.
  const entry = CATALOG.find((row) => row.id === "google/gemini-4-argon");
  assert.ok(entry, "gemini-4-argon is registered");
  assert.ok(entry.contextWindow >= 220_000, `${entry.contextWindow} below the safe band`);
  assert.ok(entry.contextWindow <= 290_000, `${entry.contextWindow} above the safe band`);
});

test("prices are documented numbers, not zero, and cacheRead never exceeds input", () => {
  for (const entry of CATALOG) {
    assert.ok(entry.usd.input > 0, `${entry.id}: input price missing`);
    assert.ok(entry.usd.output > 0, `${entry.id}: output price missing`);
    assert.ok(entry.usd.cacheRead <= entry.usd.input, `${entry.id}: cacheRead > input`);
  }
});

test("only models with a real thinking control declare one", () => {
  for (const entry of CATALOG) {
    if (entry.thinking.kind === "effort") {
      // A forced thinker must hide `off`: `thinking:{type:"disabled"}` is a 422
      // on this gateway, so the off switch has to be unrepresentable.
      assert.equal(entry.thinking.levels.off, null, `${entry.id}: off must be null`);
      const strings = Object.entries(entry.thinking.levels).filter(([, v]) => typeof v === "string");
      assert.ok(strings.length > 0, `${entry.id}: effort map has no sendable level`);
      for (const [level, value] of strings) {
        assert.ok(
          ["minimal", "low", "medium", "high"].includes(value as string),
          `${entry.id}: ${level} maps to an unprobed value '${String(value)}'`,
        );
      }
    }
  }
});

test("every third-party row declares no thinking control (measured: accepted-and-ignored)", () => {
  for (const entry of CATALOG) {
    if (entry.vendor === "writer") continue;
    assert.equal(entry.thinking.kind, "none", `${entry.id}: the gateway accepts reasoning_effort and ignores it`);
  }
});

test("palmyra-x5 and palmyra-x4 are not reasoning models", () => {
  for (const id of ["palmyra-x5", "palmyra-x4"]) {
    const entry = CATALOG.find((row) => row.id === id);
    assert.ok(entry);
    assert.equal(entry.thinking.kind, "none", `${id} measured no reasoning_content`);
  }
});

test("vision flags match the measured control probes", () => {
  const byId = new Map(CATALOG.map((entry) => [entry.id, entry]));
  assert.deepEqual(byId.get("palmyra-x6")?.input, ["text", "image"]);
  assert.deepEqual(byId.get("palmyra-x5")?.input, ["text", "image"]);
  assert.deepEqual(byId.get("palmyra-x4")?.input, ["text"]);
  assert.deepEqual(byId.get("writer-agent-llm")?.input, ["text"]);
});

test("buildModels produces one pi model per catalog row", () => {
  const models = buildModels(DEFAULT_BASE_URL);
  assert.equal(models.length, CATALOG.length);
  for (const model of models) {
    assert.equal(model.provider, PROVIDER_ID);
    assert.equal(model.api, "openai-completions");
    assert.equal(model.baseUrl, DEFAULT_BASE_URL);
    assert.ok(model.maxTokens > 0);
    assert.ok(model.contextWindow >= UNKNOWN_MODEL_DEFAULTS.contextWindow);
  }
});

test("provenance notes exist for the unmeasured numbers", () => {
  // These two strings are the honest caveats; if someone deletes them the README
  // loses the only sentence that says the windows are documented, not measured.
  assert.match(WINDOW_PROVENANCE_NOTE, /not measured|Neither is measured/i);
  assert.match(NO_CACHE_PRICE_NOTE, /cache/i);
});