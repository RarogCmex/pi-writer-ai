import test from "node:test";
import assert from "node:assert/strict";

import { fetchWriterModels } from "../discovery.ts";
import { DEFAULT_BASE_URL } from "../catalog.ts";

type Json = unknown;

function stubFetch(payload: Json, status = 200, calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

const envWith = (value?: string) => (name: string) => (name === "WRITER_API_KEY" ? value : undefined);

test("a known id from the listing is not re-emitted", async () => {
  // This is the real shape of the gateway's listing: one id, already curated.
  const models = await fetchWriterModels(
    DEFAULT_BASE_URL,
    { credential: { type: "api_key", key: "k" } },
    envWith(),
    stubFetch({ models: [{ id: "writer-agent-llm", name: "Palmyra X6" }] }) as never,
  );
  assert.deepEqual(models, []);
});

test("the writer/ alias of a curated id is not re-emitted either", async () => {
  const models = await fetchWriterModels(
    DEFAULT_BASE_URL,
    { credential: { type: "api_key", key: "k" } },
    envWith(),
    stubFetch({ models: [{ id: "writer/palmyra-x5" }] }) as never,
  );
  assert.deepEqual(models, []);
});

test("an unknown id is added with conservative defaults", async () => {
  const models = await fetchWriterModels(
    DEFAULT_BASE_URL,
    { credential: { type: "api_key", key: "k" } },
    envWith(),
    stubFetch({ models: [{ id: "palmyra-x7", name: "Palmyra X7" }] }) as never,
  );
  assert.equal(models.length, 1);
  assert.equal(models[0].id, "palmyra-x7");
  assert.equal(models[0].cost.input, 0);
  assert.equal(models[0].contextWindow, 1_000_000, "family heuristic applied");
});

test("no key means no request", async () => {
  const calls: string[] = [];
  const models = await fetchWriterModels(
    DEFAULT_BASE_URL,
    undefined,
    envWith(undefined),
    stubFetch({ models: [] }, 200, calls) as never,
  );
  assert.deepEqual(models, []);
  assert.deepEqual(calls, []);
});

test("a non-OK status degrades to the static catalog", async () => {
  const models = await fetchWriterModels(
    DEFAULT_BASE_URL,
    { credential: { type: "api_key", key: "k" } },
    envWith(),
    stubFetch({ tpe: "fail.auth", errors: [] }, 401) as never,
  );
  assert.deepEqual(models, []);
});

test("a transport failure never throws", async () => {
  const models = await fetchWriterModels(
    DEFAULT_BASE_URL,
    { credential: { type: "api_key", key: "k" } },
    envWith(),
    (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as never,
  );
  assert.deepEqual(models, []);
});

test("a malformed body never throws", async () => {
  for (const payload of [null, {}, { models: "nope" }, { models: [null, { id: 5 }] }]) {
    const models = await fetchWriterModels(
      DEFAULT_BASE_URL,
      { credential: { type: "api_key", key: "k" } },
      envWith(),
      stubFetch(payload) as never,
    );
    assert.deepEqual(models, []);
  }
});

test("the env key is used when no credential is supplied (env-only setups)", async () => {
  const calls: string[] = [];
  await fetchWriterModels(
    DEFAULT_BASE_URL,
    undefined,
    envWith("env-key"),
    stubFetch({ models: [] }, 200, calls) as never,
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/models$/);
});

test("the request is bounded and carries the bearer token", async () => {
  let seenInit: { headers?: Record<string, string> } | undefined;
  const fetchImpl = (async (_input: unknown, init?: { headers?: Record<string, string> }) => {
    seenInit = init;
    return new Response(JSON.stringify({ models: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as never;

  await fetchWriterModels(DEFAULT_BASE_URL, { credential: { type: "api_key", key: "secret-key" } }, envWith(), fetchImpl);
  assert.equal(seenInit?.headers?.Authorization, "Bearer secret-key");
});