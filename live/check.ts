/**
 * Live harness — run explicitly (`npm run live`), never as part of `npm test`.
 *
 * ## Cost classes (the header is a claim; the ledger proves it)
 *
 *  - FREE-BY-CONSTRUCTION — rejected before inference: the listing GET, the
 *    garbage-key 401, the unknown-model 404, and every payload capture that
 *    throws before send. A rejected call is not billed.
 *  - BILLED — accepted generations. Every one is `max_tokens <= 24` (the floor
 *    this gateway enforces on palmyra-x5 is 16) and itemized in the ledger.
 *
 * BILLED checks run on a fixed smoke set (four Palmyra ids + one representative
 * per third-party vendor), not on the whole catalog: 47 rows x 24 tokens on
 * gpt-6-astra ($50/1M out) is real money for no extra information. Everything
 * else is covered by the FREE payload capture, which loops the full catalog.
 *
 * ## Rate discipline
 *
 * A full-catalog sweep is a maintenance action, not a runtime path — do it
 * gently and never read a single 502 as "this model is gone". On 2026-12-12 a
 * 92-id sweep coincided with Cloudflare 502s on `claude-fable-5.2` and
 * `gemini-3.7/3.8-flash` while `palmyra-x6`, `gpt-6.2-sol` and `GET /models`
 * stayed 200: per-upstream flakiness, not an IP-level WAF block. Keep sweeps
 * sequential, keep `max_tokens` tiny, retry an HTML 502 later, and record the
 * sweep in `research/raw/ledger.md`. `npm run probe` is the throttled sweeper
 * (750 ms apart, aborts on a WAF 403) — use it instead of an ad-hoc burst.
 *
 * Key source: `WRITER_API_KEY`, or `secret.env` next to this package (`KEY1`).
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { normalizeContext } from "@earendil-works/pi-ai";

import { DEFAULT_BASE_URL, PROVIDER_ID } from "../catalog.ts";
import { buildModels } from "../models.ts";
import { applyWriterRewrite } from "../errors.ts";

interface LedgerRow {
  check: string;
  model?: string;
  surface: string;
  status: number;
  class: "free" | "billed";
  billed: boolean;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  note?: string;
}

const ledger: LedgerRow[] = [];
let failures = 0;

function loadEnvFile(): void {
  if (process.env.WRITER_API_KEY) return;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidate = join(here, "..", "secret.env");
  try {
    const raw = readFileSync(candidate, "utf8");
    for (const line of raw.split("\n")) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(line);
      if (!match) continue;
      if (!process.env[match[1]]) process.env[match[1]] = match[2];
    }
    if (!process.env.WRITER_API_KEY && process.env.KEY1) {
      process.env.WRITER_API_KEY = process.env.KEY1.trim();
    }
  } catch {
    // No secret.env — WRITER_API_KEY alone is fine.
  }
}

function fingerprint(key: string): string {
  // Never print or store a raw key.
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `${key.slice(0, 3)}…${hash.toString(16)}`;
}

function pass(name: string, detail = ""): void {
  console.log(`[PASS] ${name}${detail ? `\n       ${detail}` : ""}`);
}

function fail(name: string, detail: string): void {
  failures += 1;
  console.error(`[FAIL] ${name}\n       ${detail}`);
}

function assertEqual(name: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) pass(name, `= ${JSON.stringify(actual)}`);
  else fail(name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function assertTrue(name: string, condition: boolean, detail: string): void {
  if (condition) pass(name, detail);
  else fail(name, detail);
}

async function main(): Promise<void> {
  loadEnvFile();
  const apiKey = (process.env.WRITER_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error("WRITER_API_KEY is not set and secret.env carries no KEY1 — refusing to run half-checked.");
  }
  const baseUrl = (process.env.WRITER_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  console.log(`Writer live harness — base ${baseUrl}, key ${fingerprint(apiKey)}\n`);

  // ---- FREE: the listing -------------------------------------------------
  {
    const response = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const body = (await response.json()) as { models?: Array<{ id?: string }> };
    const ids = (body.models ?? []).map((row) => row.id).filter(Boolean) as string[];
    ledger.push({ check: "list models", surface: "GET /models", status: response.status, class: "free", billed: false });
    assertEqual("listing returns 200", response.status, 200);
    assertTrue("listing advertises writer-agent-llm", ids.includes("writer-agent-llm"), ids.join(", ") || "(empty)");
  }

  // ---- FREE: a garbage key is rejected (proof the gate is closed) --------
  {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: "Bearer definitely-not-a-writer-key", "Content-Type": "application/json" },
      body: JSON.stringify({ model: "palmyra-x6", messages: [{ role: "user", content: "x" }], max_tokens: 16 }),
    });
    const text = await response.text();
    ledger.push({ check: "garbage key", surface: "POST /chat/completions", status: response.status, class: "free", billed: false });
    assertEqual("a garbage key is rejected with 401", response.status, 401);
    const rewritten = applyWriterRewrite(`401 ${text}`);
    assertTrue("the 401 rewrite is readable", Boolean(rewritten && /Writer rejected the API key/.test(rewritten)), rewritten ?? "(no rewrite)");
  }

  // ---- FREE: an impossible model id ---------------------------------------
  {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "does-not-exist-xyz", messages: [{ role: "user", content: "x" }], max_tokens: 16 }),
    });
    const text = await response.text();
    ledger.push({ check: "unknown model", surface: "POST /chat/completions", status: response.status, class: "free", billed: false });
    assertEqual("an unknown model 404s", response.status, 404);
    const rewritten = applyWriterRewrite(`404 ${text}`);
    assertTrue("the 404 rewrite names the served ids", Boolean(rewritten && /palmyra-x6/.test(rewritten)), rewritten ?? "(no rewrite)");
  }

  // ---- FREE: payload capture through the real adapter ---------------------
  {
    const api = openAICompletionsApi() as unknown as {
      streamSimple: (model: unknown, context: unknown, options?: Record<string, unknown>) => { result: () => Promise<unknown> };
    };
    for (const model of buildModels(baseUrl)) {
      let body: Record<string, unknown> | undefined;
      const stream = api.streamSimple(
        model,
        normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 0 }], tools: [] }),
        {
          apiKey,
          onPayload: (payload: unknown) => {
            body = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
          },
          fetch: async () => {
            throw new Error("payload captured before send");
          },
        },
      );
      await stream.result().catch(() => {});
      const rejected = ["prompt_cache_retention", "store", "thinking"].filter((field) => body && field in body);
      assertTrue(
        `wire: ${model.id} carries no rejected field`,
        Boolean(body) && rejected.length === 0,
        rejected.length ? `leaked ${rejected.join(", ")}` : `fields: ${Object.keys(body ?? {}).join(", ")}`,
      );
    }
  }

  // ---- BILLED: every catalog model answers at a tiny cap ------------------
  const api = openAICompletionsApi() as unknown as {
    streamSimple: (
      model: unknown,
      context: unknown,
      options?: Record<string, unknown>,
    ) => { result: () => Promise<{ stopReason?: string; errorMessage?: string; content?: unknown[]; usage?: Record<string, number> }> };
  };

  type ChatResult = {
    stopReason?: string;
    errorMessage?: string;
    usage?: Record<string, number>;
    text: string;
    reasoning: string;
  };

  async function chat(modelId: string, options: Record<string, unknown>): Promise<ChatResult> {
    const model = buildModels(baseUrl).find((row) => row.id === modelId);
    if (!model) throw new Error(`no such catalog model: ${modelId}`);
    const stream = api.streamSimple(
      model,
      normalizeContext({
        messages: [{ role: "user", content: (options.prompt as string) ?? "Say OK", timestamp: 0 }],
        tools: [],
      }),
      {
        apiKey,
        maxTokens: 24,
        ...options,
        onPayload: () => undefined,
      },
    );
    const result = await stream.result();
    const blocks = (result.content ?? []) as Array<{ type: string; text?: string; thinking?: string }>;
    const text = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
    const reasoning = blocks.filter((b) => b.type === "thinking").map((b) => String((b as { thinking?: string }).thinking ?? "")).join("");
    return { stopReason: result.stopReason, errorMessage: result.errorMessage, usage: result.usage, text, reasoning };
  }

  const SMOKE_IDS = [
    "writer-agent-llm",
    "palmyra-x6",
    "palmyra-x5",
    "palmyra-x4",
    "anthropic/claude-sonnet-5.5",
    "openai/gpt-6-luna",
    "deepseek/deepseek-v4-flash",
    "google/gemini-4-argon",
    "moonshotai/kimi-k2.6",
    "z-ai/glm-5",
  ];

  for (const id of SMOKE_IDS) {
    const result = await chat(id, { prompt: "Say OK" });
    const billed = result.stopReason !== "error";
    ledger.push({
      check: "chat completes",
      model: id,
      surface: "POST /chat/completions",
      status: billed ? 200 : 500,
      class: billed ? "billed" : "free",
      billed,
      inputTokens: result.usage?.input,
      outputTokens: result.usage?.output,
      reasoningTokens: result.usage?.reasoning,
      note: result.errorMessage,
    });
    assertTrue(
      `chat: ${id} answers (cap 24)`,
      billed,
      result.errorMessage ?? `stop=${result.stopReason} out=${result.usage?.output ?? "?"} text=${JSON.stringify(result.text.slice(0, 40))}`,
    );
  }

  // ---- BILLED: thinking is observable on the two X6-family models ---------
  for (const id of ["palmyra-x6", "writer-agent-llm"]) {
    const low = await chat(id, { reasoning: "minimal", prompt: "List three colours." });
    const high = await chat(id, { reasoning: "high", prompt: "List three colours." });
    for (const [label, result] of [["minimal", low], ["high", high]] as const) {
      ledger.push({
        check: `thinking ${label}`,
        model: id,
        surface: "POST /chat/completions",
        status: 200,
        class: "billed",
        billed: true,
        inputTokens: result.usage?.input,
        outputTokens: result.usage?.output,
        reasoningTokens: result.usage?.reasoning,
      });
    }
    const lowTokens = low.usage?.reasoning ?? 0;
    const highTokens = high.usage?.reasoning ?? 0;
    assertTrue(
      `thinking: ${id} high >= minimal (measured, not assumed)`,
      highTokens >= lowTokens,
      `minimal=${lowTokens}, high=${highTokens}`,
    );
  }

  // ---- BILLED: a tool round-trip on the agent id --------------------------
  {
    const model = buildModels(baseUrl).find((row) => row.id === "writer-agent-llm")!;
    const stream = api.streamSimple(
      model,
      normalizeContext({
        messages: [{ role: "user", content: "What is the weather in Paris?", timestamp: 0 }],
        tools: [
          {
            name: "get_weather",
            description: "Get the weather for a city",
            parameters: {
              type: "object",
              properties: { city: { type: "string" } },
              required: ["city"],
            },
          },
        ],
      }),
      { apiKey, maxTokens: 24 },
    );
    const result = await stream.result();
    ledger.push({
      check: "tool call",
      model: "writer-agent-llm",
      surface: "POST /chat/completions",
      status: 200,
      class: "billed",
      billed: true,
      inputTokens: result.usage?.input,
      outputTokens: result.usage?.output,
    });
    const blocks = (result.content ?? []) as Array<{ type: string; name?: string }>;
    const toolUse = blocks.find((block) => block.type === "toolCall" || block.type === "tool-call" || block.type === "tool_use");
    assertTrue(
      "tool: writer-agent-llm emits a tool call",
      Boolean(toolUse),
      toolUse ? `tool=${(toolUse as { name?: string }).name}` : `blocks=${blocks.map((b) => b.type).join(",")}`,
    );
  }

  // ---- Ledger: assert no holes, then print -------------------------------
  const missing = ledger.filter((row) => row.billed && (row.inputTokens === undefined || row.outputTokens === undefined));
  assertTrue(
    "ledger: every billed row carries tokens",
    missing.length === 0,
    missing.length ? `${missing.length} row(s) with hole(s): ${missing.map((row) => row.check).join(", ")}` : `${ledger.length} rows`,
  );

  const billedRows = ledger.filter((row) => row.billed);
  const spend = billedRows.reduce((sum, row) => sum + (row.outputTokens ?? 0), 0);
  console.log(`\nLedger (${ledger.length} rows, ${billedRows.length} billed, ${spend} output tokens):`);
  for (const row of ledger) {
    const tokens = row.billed ? ` in=${row.inputTokens ?? "?"} out=${row.outputTokens ?? "?"} reason=${row.reasoningTokens ?? "-"}` : "";
    console.log(
      `  [${row.class.padEnd(6)}] ${row.check.padEnd(42)} ${row.surface.padEnd(24)} ${row.status}${tokens}${
        row.note ? ` — ${row.note.slice(0, 80)}` : ""
      }`,
    );
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exitCode = 1;
  } else {
    console.log("\nAll checks passed.");
  }
}

await main();