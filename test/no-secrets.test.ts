/**
 * A forward gate, not a one-off check: every tracked file is scanned on `npm test`
 * so a key cannot land in the repo by accident later. The real key values are read
 * from the gitignored `secret.env` when it exists; the generic patterns run always,
 * so the gate still bites on a machine that has no keys.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Tracked files only — that is exactly what leaves the machine on a push. */
function trackedFiles(): string[] {
  return execFileSync("git", ["-C", root, "ls-files"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
}

/** `key=value` / `key = "value"` lines, minus comments. */
function envValues(path: string): string[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => line.slice(line.indexOf("=") + 1).trim().replace(/^['"]|['"]$/g, ""))
    .filter((value) => value.length >= 8);
}

const GENERIC: Record<string, RegExp> = {
  "OpenAI key": /\bsk-[A-Za-z0-9_-]{20,}/,
  "Anthropic key": /\bsk-ant-[A-Za-z0-9_-]{20,}/,
  "AWS access key id": /\bAKIA[0-9A-Z]{16}\b/,
  "GitHub token": /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/,
  "GitLab token": /\bglpat-[A-Za-z0-9_-]{20,}/,
  "Slack token": /\bxox[baprs]-[A-Za-z0-9-]{12,}/,
  "Google API key": /\bAIza[0-9A-Za-z_-]{35}\b/,
  "private key block": /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  "JSON web token": /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
};

test("no tracked file contains a real key from secret.env", () => {
  const secrets = envValues(resolve(root, "secret.env"));
  if (secrets.length === 0) return; // no keys on this machine: generic gate only
  const offenders: string[] = [];
  for (const file of trackedFiles()) {
    const body = readFileSync(resolve(root, file), "latin1");
    for (const secret of secrets) {
      // A 12-character slice is already a leak: it narrows the search space.
      for (let offset = 0; offset + 12 <= secret.length; offset += 1) {
        if (body.includes(secret.slice(offset, offset + 12))) {
          offenders.push(`${file} (slice at ${offset})`);
          break;
        }
      }
    }
  }
  assert.deepEqual(offenders, [], `secret material is tracked: ${offenders.join(", ")}`);
});

test("no tracked file contains an obvious credential pattern", () => {
  const offenders: string[] = [];
  for (const file of trackedFiles()) {
    // Binary-ish and intentionally fake fixtures are excluded by name.
    if (file.endsWith(".png") || file.endsWith(".html")) continue;
    const body = readFileSync(resolve(root, file), "latin1");
    for (const [label, pattern] of Object.entries(GENERIC)) {
      if (pattern.test(body)) offenders.push(`${file}: ${label}`);
    }
  }
  assert.deepEqual(offenders, [], `credential-looking strings: ${offenders.join(", ")}`);
});

test("secret.env itself is neither tracked nor un-ignored", () => {
  const tracked = trackedFiles();
  assert.ok(!tracked.includes("secret.env"), "secret.env must never be committed");
  const ignored = execFileSync("git", ["-C", root, "check-ignore", "secret.env"], { encoding: "utf8" });
  assert.match(ignored, /secret\.env/, "secret.env must stay gitignored");
});
