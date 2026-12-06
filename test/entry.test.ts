/**
 * Fake-pi entry tests: prove the wiring without a real pi process.
 *
 * The stub models pi's real sequencing: `message_end` replacement is applied IN
 * PLACE on the object agent-core already stored, so a second reader sees the
 * rewrite rather than the gateway text.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Handler = (event: any, ctx?: any) => any;

interface FakePi {
  registerProvider: (provider: unknown) => void;
  on: (event: string, handler: Handler) => () => void;
  emit: (event: string, payload: any, ctx?: any) => any;
  registered: unknown[];
  handlers: Map<string, Handler[]>;
}

function makeFakePi(): FakePi {
  const handlers = new Map<string, Handler[]>();
  const registered: unknown[] = [];
  return {
    registered,
    handlers,
    registerProvider(provider) {
      registered.push(provider);
    },
    on(event, handler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => handlers.set(event, list.filter((h) => h !== handler));
    },
    emit(event, payload, ctx) {
      let result: any;
      for (const handler of handlers.get(event) ?? []) result = handler(payload, ctx) ?? result;
      return result;
    },
  };
}

/** pi's `_replaceMessageInPlace`: mutate the stored object, keep its identity. */
function replaceInPlace(target: Record<string, unknown>, replacement: Record<string, unknown>): void {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, replacement);
}

function errorStop(provider: string, errorMessage: string): Record<string, unknown> {
  return {
    role: "assistant",
    provider,
    stopReason: "error",
    errorMessage,
    timestamp: 0,
    content: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0 },
  };
}

async function loadExtension() {
  const dir = await mkdtemp(join(tmpdir(), "pi-writer-entry-"));
  const savedHome = process.env.HOME;
  const savedAgentDir = process.env.PI_CODING_AGENT_DIR;
  const savedKey = process.env.WRITER_API_KEY;
  process.env.HOME = dir;
  process.env.PI_CODING_AGENT_DIR = join(dir, "agent");
  delete process.env.WRITER_API_KEY;

  const mod = await import("../index.ts");
  const pi = makeFakePi();
  (mod.default as (api: unknown) => void)(pi);

  return {
    pi,
    async cleanup() {
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
      if (savedAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = savedAgentDir;
      if (savedKey !== undefined) process.env.WRITER_API_KEY = savedKey;
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test("the extension registers exactly one provider with the writer id", async () => {
  const { pi, cleanup } = await loadExtension();
  try {
    assert.equal(pi.registered.length, 1);
    const provider = pi.registered[0] as { id: string; getModels: () => Array<{ id: string }> };
    assert.equal(provider.id, "writer");
    assert.equal(provider.getModels().length > 4, true, "Palmyra + third-party rows");
    assert.equal(
      provider.getModels().some((model) => model.id === "palmyra-x6"),
      true,
    );
  } finally {
    await cleanup();
  }
});

test("a writer 401 is rewritten in place and keeps the raw body", async () => {
  const { pi, cleanup } = await loadExtension();
  try {
    const message = errorStop(
      "writer",
      '401 {"tpe":"fail.auth","errors":[{"description":"Invalid API key","key":"fail.auth.generic"}],"extras":null}',
    );
    const result = pi.emit("message_end", { message });
    assert.ok(result?.message);
    replaceInPlace(message, result.message);
    assert.match(String(message.errorMessage), /^writer: /);
    assert.match(String(message.errorMessage), /Invalid API key/);
    assert.match(String(message.errorMessage), /app\.writer\.com/);
  } finally {
    await cleanup();
  }
});

test("an overflow-shaped writer rejection becomes a compaction trigger", async () => {
  const { pi, cleanup } = await loadExtension();
  try {
    const message = errorStop(
      "writer",
      "400 {\"tpe\":\"fail.input\",\"errors\":[{\"description\":\"maximum context length is 128000 tokens\"}]}",
    );
    const result = pi.emit("message_end", { message });
    replaceInPlace(message, result.message);
    assert.match(String(message.errorMessage), /^context_length_exceeded:/);
  } finally {
    await cleanup();
  }
});

test("other providers and successful turns are untouched", async () => {
  const { pi, cleanup } = await loadExtension();
  try {
    const foreign = errorStop(
      "openai",
      '401 {"tpe":"fail.auth","errors":[{"description":"Invalid API key"}]}',
    );
    assert.equal(pi.emit("message_end", { message: foreign }), undefined);
    assert.match(String(foreign.errorMessage), /^401 /, "foreign provider untouched");

    const okTurn = { ...errorStop("writer", "whatever"), stopReason: "stop" };
    assert.equal(pi.emit("message_end", { message: okTurn }), undefined);

    const nonError = { role: "user", content: "hi" };
    assert.equal(pi.emit("message_end", { message: nonError }), undefined);
  } finally {
    await cleanup();
  }
});

test("a rewrite is idempotent across a second message_end pass", async () => {
  const { pi, cleanup } = await loadExtension();
  try {
    const message = errorStop(
      "writer",
      '404 {"tpe":"fail.not_found","errors":[{"description":"Model \'ghost\' is not available for this organization."}]}',
    );
    const first = pi.emit("message_end", { message });
    replaceInPlace(message, first.message);
    const snapshot = message.errorMessage;
    const second = pi.emit("message_end", { message });
    assert.equal(second, undefined, "no second rewrite");
    assert.equal(message.errorMessage, snapshot);
  } finally {
    await cleanup();
  }
});