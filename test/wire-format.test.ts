/**
 * Wire-format tests — the highest-value layer.
 *
 * These drive pi-ai's REAL adapter with a stub `fetch` that records the URL and
 * throws, plus `onPayload` to capture the outgoing body. Nothing reaches the
 * network and nothing is billed. What they catch that typecheck cannot: a compat
 * flag that is wrong about the bytes, and — the case that matters here — a field
 * the gateway rejects with a 422 shipping anyway.
 */

import test from "node:test";
import assert from "node:assert/strict";

// Subpath imports are legal in tests (real Node resolution); only `index.ts` is
// restricted to the bare specifier, which pi's loader aliases.
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { normalizeContext } from "@earendil-works/pi-ai";
import type { ThinkingLevel } from "@earendil-works/pi-ai";

import { buildModels } from "../models.ts";
import { DEFAULT_BASE_URL, PROVIDER_ID } from "../catalog.ts";

const api = openAICompletionsApi() as unknown as {
  streamSimple: (
    model: unknown,
    context: unknown,
    options?: Record<string, unknown>,
  ) => { result: () => Promise<unknown> };
};

interface Capture {
  url?: string;
  body?: Record<string, unknown>;
}

async function capture(
  model: unknown,
  options: Record<string, unknown> = {},
  contextOverride?: unknown,
): Promise<Capture> {
  const captured: Capture = {};
  const context =
    contextOverride ??
    normalizeContext({
      messages: [{ role: "user", content: "hello", timestamp: 0 }],
      tools: [],
    });

  const stream = api.streamSimple(model, context, {
    apiKey: "test-key",
    ...options,
    onPayload: (payload: unknown) => {
      captured.body = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
    },
    fetch: async (url: string) => {
      captured.url = String(url);
      throw new Error("stop after payload capture");
    },
  });
  await stream.result().catch(() => {});
  return captured;
}

const LEVELS: Array<ThinkingLevel | undefined> = [
  undefined,
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

const models = buildModels(DEFAULT_BASE_URL);
const modelById = new Map(models.map((model) => [model.id, model]));

test("the request targets the chat-completions endpoint on the configured base", async () => {
  const captured = await capture(modelById.get("palmyra-x6"));
  assert.equal(captured.url, `${DEFAULT_BASE_URL}/chat/completions`);
  assert.equal(captured.body?.model, "palmyra-x6");
  assert.equal(captured.body?.stream, true);
});

test("streaming asks for usage and never sends the rejected retention fields", async () => {
  const captured = await capture(modelById.get("palmyra-x6"), { cacheRetention: "long" });
  const body = captured.body!;
  assert.deepEqual(body.stream_options, { include_usage: true });
  // Measured 422s on 2026-12-06. Their absence is the whole point of
  // supportsLongCacheRetention:false and supportsStore:false.
  assert.equal("prompt_cache_retention" in body, false);
  assert.equal("store" in body, false);
  assert.equal("prompt_cache_key" in body, false);
  assert.equal("priority" in body, false);
});

test("the developer role never goes out; system does", async () => {
  // pi 1.8.0 carries the system prompt as `context.systemPrompt`; normalizeContext
  // folds it into a leading system message, which is the field this test guards.
  const captured = await capture(modelById.get("palmyra-x6"), {}, normalizeContext({
    systemPrompt: "be terse",
    messages: [{ role: "user", content: "hi", timestamp: 0 }],
    tools: [],
  }));
  const messages = captured.body?.messages as Array<{ role: string }>;
  assert.equal(messages[0].role, "system");
  assert.equal(messages.some((message) => message.role === "developer"), false);
});

test("the output cap uses the honored field name", async () => {
  const captured = await capture(modelById.get("palmyra-x6"), { maxTokens: 256 });
  assert.equal(captured.body?.max_completion_tokens, 256);
  assert.equal("max_tokens" in (captured.body ?? {}), false);
});

test("reasoning models send a top-level reasoning_effort for supported levels", async () => {
  for (const level of ["minimal", "low", "medium", "high"] as const) {
    const captured = await capture(modelById.get("palmyra-x6"), { reasoning: level });
    assert.equal(captured.body?.reasoning_effort, level, `level ${level}`);
    assert.equal("thinking" in (captured.body ?? {}), false, "the thinking object is a 422 here");
  }
});

test("no internal pi level name ever leaks for xhigh/max (they are unmapped)", async () => {
  for (const level of ["xhigh", "max"] as const) {
    const captured = await capture(modelById.get("palmyra-x6"), { reasoning: level });
    const effort = captured.body?.reasoning_effort;
    assert.notEqual(effort, "xhigh");
    assert.notEqual(effort, "max");
    // Clamped to the highest mapped level — the user's intent is preserved, not dropped.
    assert.equal(effort, "high", `level ${level} clamps to high`);
  }
});

test("a non-reasoning model never carries a reasoning field at any level", async () => {
  for (const id of ["palmyra-x5", "palmyra-x4"]) {
    for (const level of LEVELS) {
      const captured = await capture(modelById.get(id), { reasoning: level });
      assert.equal("reasoning_effort" in (captured.body ?? {}), false, `${id}/${String(level)}`);
      assert.equal("thinking" in (captured.body ?? {}), false, `${id}/${String(level)}`);
    }
  }
});

test("catalog-wide: every model × every level produces a body with no rejected field", async () => {
  for (const model of models) {
    for (const level of LEVELS) {
      const captured = await capture(model, { reasoning: level });
      const body = captured.body ?? {};
      assert.equal(body.model, model.id, `${model.id}: id must be echoed in the request`);
      assert.equal(models.length > 0, true);
      assert.equal("prompt_cache_retention" in body, false, `${model.id}/${String(level)}: retention`);
      assert.equal("store" in body, false, `${model.id}/${String(level)}: store`);
      assert.equal("thinking" in body, false, `${model.id}/${String(level)}: thinking object`);
    }
  }
});

test("tool definitions carry no strict flag and keep their schema", async () => {
  const captured = await capture(
    modelById.get("palmyra-x6"),
    {},
    normalizeContext({
      messages: [{ role: "user", content: "weather in Paris?", timestamp: 0 }],
      tools: [
        {
          name: "get_weather",
          description: "Get weather",
          parameters: {
            type: "object",
            properties: { city: { type: "string" } },
            required: ["city"],
          },
        },
      ],
    }),
  );
  const tools = captured.body?.tools as Array<Record<string, unknown>>;
  assert.ok(Array.isArray(tools) && tools.length === 1);
  const fn = tools[0].function as Record<string, unknown>;
  assert.equal(fn.name, "get_weather");
  assert.equal("strict" in fn, false, "supportsStrictMode:false must keep strict off the wire");
  assert.equal(tools[0].type, "function");
});

test("temperature and top_p pass through when supplied as sampling params", async () => {
  const model = modelById.get("palmyra-x6")!;
  const captured = await capture(model, { samplingParams: { temperature: 0.3, top_p: 0.9 } });
  assert.equal(captured.body?.temperature, 0.3);
  assert.equal(captured.body?.top_p, 0.9);
});

test("the provider id never appears as a wire field", async () => {
  const captured = await capture(modelById.get("palmyra-x6"));
  assert.equal("provider" in (captured.body ?? {}), false);
  assert.equal((captured.body?.model as string).includes(PROVIDER_ID + "/"), false);
});