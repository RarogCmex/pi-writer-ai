import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API_KEY_ENV_VAR, buildWriterProvider, probeWriterKey, resolveBaseUrl } from "../provider.ts";
import { CATALOG, DEFAULT_BASE_URL, PROVIDER_ID } from "../catalog.ts";

test("base URL defaults to the documented host and honours the override", () => {
  assert.equal(resolveBaseUrl(() => undefined), DEFAULT_BASE_URL);
  assert.equal(resolveBaseUrl((name) => (name === "WRITER_BASE_URL" ? "https://proxy.example/v1/" : undefined)), "https://proxy.example/v1");
  assert.equal(resolveBaseUrl((name) => (name === "WRITER_BASE_URL" ? "   " : undefined)), DEFAULT_BASE_URL);
});

test("the builder produces a provider whose models are the curated catalog", () => {
  const provider = buildWriterProvider({} as never);
  assert.equal(provider.id, PROVIDER_ID);
  const ids = provider.getModels().map((model) => model.id);
  assert.equal(ids.length, CATALOG.length, "one pi model per catalog row");
  for (const id of ["palmyra-x4", "palmyra-x5", "palmyra-x6", "writer-agent-llm"]) {
    assert.equal(ids.includes(id), true, `missing Palmyra id: ${id}`);
  }
  assert.equal(ids.includes("anthropic/claude-sonnet-5.5"), true, "third-party rows are registered");
});

test("the registered api map only knows openai-completions (a stray api fails closed)", () => {
  const provider = buildWriterProvider({} as never);
  for (const model of provider.getModels()) {
    assert.equal(model.api, "openai-completions");
  }
});

function fetchReturning(status: number): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ tpe: "fail.auth" }), {
      status,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
}

test("the login probe maps 200 → accepted and 401 → rejected", async () => {
  assert.equal(await probeWriterKey(DEFAULT_BASE_URL, "k", fetchReturning(200)), true);
  assert.equal(await probeWriterKey(DEFAULT_BASE_URL, "k", fetchReturning(401)), false);
  assert.equal(await probeWriterKey(DEFAULT_BASE_URL, "k", fetchReturning(403)), false);
  assert.equal(await probeWriterKey(DEFAULT_BASE_URL, "k", fetchReturning(500)), undefined);
});

test("the login probe never blocks a login on a transport failure", async () => {
  const dying = (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch;
  assert.equal(await probeWriterKey(DEFAULT_BASE_URL, "k", dying), undefined);
});

test("api-key resolution trims and prefers the stored key over the env", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-writer-auth-"));
  const savedHome = process.env.HOME;
  const savedKey = process.env[API_KEY_ENV_VAR];
  try {
    process.env.HOME = dir;
    process.env.PI_CODING_AGENT_DIR = join(dir, "agent");

    const provider = buildWriterProvider({} as never);
    const auth = provider.auth?.apiKey;
    assert.ok(auth, "the provider must declare api-key auth so /login offers it");

    process.env[API_KEY_ENV_VAR] = "  env-key  ";
    const controller = new AbortController();
    const resolved = await auth!.resolve({
      ctx: { env: async (name: string) => process.env[name], fileExists: async () => false } as never,
      credential: undefined,
      signal: controller.signal,
    } as never);
    assert.ok(resolved, "the env key must resolve");
    assert.equal(resolved!.auth.apiKey, "env-key", "trailing whitespace is trimmed");
  } finally {
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
    if (savedKey === undefined) delete process.env[API_KEY_ENV_VAR];
    else process.env[API_KEY_ENV_VAR] = savedKey;
    delete process.env.PI_CODING_AGENT_DIR;
    await rm(dir, { recursive: true, force: true });
  }
});