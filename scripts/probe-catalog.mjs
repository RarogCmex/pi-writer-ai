#!/usr/bin/env node
/**
 * Throttled catalog sweep — the safe way to re-probe every id.
 *
 * Why this exists: a 92-id back-to-back sweep on 2026-12-12 tripped Writer's
 * web application firewall. For seven minutes every `google/gemini-4-carbon`
 * request in a live pi session came back `403 Request blocked | WRITER`. The
 * gateway is fine with a gentle pace; it is not fine with a burst.
 *
 * Defaults are deliberately slow: 750 ms between calls, `max_tokens: 16`, one
 * retry on a 5xx with a 5 s backoff. A 403 ABORTS the sweep immediately — do
 * not keep pushing a blocked gateway.
 *
 * Usage:
 *   node scripts/probe-catalog.mjs                  # catalog + excluded, gently
 *   node scripts/probe-catalog.mjs --delay 1500     # even gentler
 *   node scripts/probe-catalog.mjs --only google/gemini-4-carbon
 *   node scripts/probe-catalog.mjs --extra openai/gpt-6.3-astra
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

function loadKey() {
  if (process.env.WRITER_API_KEY?.trim()) return process.env.WRITER_API_KEY.trim();
  try {
    const raw = readFileSync(join(root, "secret.env"), "utf8");
    for (const line of raw.split("\n")) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(line);
      if (!m) continue;
      if (m[1] === "KEY1" && m[2].trim()) return m[2].trim();
      if (!process.env[m[1]]) process.env[m[1]] = m[2];
    }
    if (process.env.WRITER_API_KEY?.trim()) return process.env.WRITER_API_KEY.trim();
  } catch {
    // fall through to the error below
  }
  throw new Error("WRITER_API_KEY is not set and secret.env carries no KEY1");
}

function parseArgs(argv) {
  const opts = { delayMs: 750, maxTokens: 16, only: [], extra: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--delay") opts.delayMs = Number(argv[++i]);
    else if (arg === "--max-tokens") opts.maxTokens = Number(argv[++i]);
    else if (arg === "--only") opts.only.push(argv[++i]);
    else if (arg === "--extra") opts.extra.push(argv[++i]);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const key = loadKey();
  const baseUrl = (process.env.WRITER_BASE_URL ?? "https://api.writer.com/v1").replace(/\/+$/, "");

  const { CATALOG, EXCLUDED_IDS } = await import(join(root, "catalog.ts"));
  const baseIds = opts.only.length > 0
    ? opts.only
    : [...CATALOG.map((e) => e.id), ...[...EXCLUDED_IDS]];
  const seen = new Set();
  const ids = [];
  for (const id of [...baseIds, ...opts.extra]) {
    const norm = id.trim().toLowerCase();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    ids.push(id);
  }

  const catalogIds = new Set(CATALOG.map((e) => e.id));
  console.log(`throttled sweep: ${ids.length} ids, ${opts.delayMs} ms apart, max_tokens ${opts.maxTokens}\n`);

  const rows = [];
  let blocked = false;
  for (const id of ids) {
    if (blocked) break;
    let row;
    for (let attempt = 1; attempt <= 2 && !blocked; attempt++) {
      const status = await probe(id, key, baseUrl, opts.maxTokens);
      if (status === "blocked") {
        blocked = true;
        console.error(`\nABORT: ${id} returned a WAF 403. Stopping the sweep — wait a few minutes before trying again.`);
        break;
      }
      row = status;
      if (row.status === "5xx" && attempt === 1) {
        await sleep(5000);
        continue;
      }
      break;
    }
    if (row) rows.push(row);
    if (opts.delayMs > 0) await sleep(opts.delayMs);
  }

  const fmt = (r) => `${String(r.status).padEnd(4)} ${r.note}`;
  console.log("\n=== ok ===");
  for (const r of rows.filter((r) => r.status === 200)) console.log(`${r.id.padEnd(40)} ${r.echo}`);
  console.log("\n=== not ok ===");
  for (const r of rows.filter((r) => r.status !== 200)) console.log(`${r.id.padEnd(40)} ${fmt(r)}`);

  const newOk = rows.filter((r) => r.status === 200 && !catalogIds.has(r.id));
  console.log(`\n${rows.length} probed, ${rows.filter((r) => r.status === 200).length} ok, ${newOk.length} outside the catalog.`);
  if (blocked) process.exitCode = 2;
}

async function probe(id, key, baseUrl, maxTokens) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 20000);
  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: id, messages: [{ role: "user", content: "hi" }], max_tokens: maxTokens }),
      signal: ac.signal,
    });
    const text = await response.text();
    if (response.status === 403) return { id, status: "blocked", note: "WAF 403" };
    if (response.status >= 500) return { id, status: "5xx", note: `${response.status} ${titleOf(text)}` };
    if (response.status === 200) {
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        return { id, status: 200, echo: "(unparsable)" };
      }
      return { id, status: 200, echo: body?.model ?? "-" };
    }
    let note = text.replace(/\s+/g, " ").slice(0, 90);
    try {
      note = JSON.parse(text)?.error?.message ?? note;
    } catch {
      // keep the raw snippet
    }
    return { id, status: response.status, note };
  } catch (error) {
    return { id, status: "ERR", note: String(error?.message ?? error) };
  } finally {
    clearTimeout(timer);
  }
}

function titleOf(html) {
  return /<title[^>]*>([^<]{1,120})<\/title>/i.exec(html)?.[1]?.trim() ?? "HTML error page";
}

main().catch((error) => {
  console.error(error?.message ?? error);
  process.exitCode = 1;
});
