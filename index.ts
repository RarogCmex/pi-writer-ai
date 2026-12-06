/**
 * Writer provider for pi.
 *
 * Registers `writer` as a first-class pi provider: a curated four-model catalog
 * (writer-agent-llm, palmyra-x6, palmyra-x5, palmyra-x4) on the OpenAI-compatible
 * chat-completions surface that api.writer.com actually serves, `/login` support
 * with a zero-inference key probe, an additive `/v1/models` overlay, and one
 * narrow error rewrite per failure class this gateway has (auth 401, model 404,
 * validation 422, overflow → auto-compaction).
 *
 * What the probes established that the docs do not say (2026-12-06):
 *   - `/v1/chat/completions` works and is OpenAI-shaped, while the documented
 *     `POST /v1/chat` returns the same body — one surface, two spellings;
 *   - `GET /v1/models` lists ONE id while four ids generate;
 *   - `reasoning_effort` is honoured (`minimal` → 1 reasoning token, `high` → 21)
 *     and cannot be switched off (`thinking:{…}` is a 422);
 *   - `prompt_cache_retention` and `role: "developer"` are both 422s;
 *   - Palmyra X6 and X5 take images; `writer-agent-llm` and Palmyra X4 do not.
 *
 * The only pi-runtime-coupled import in the package is the adapter factory below.
 */

// NOTE: pi's extension loader aliases the bare "@earendil-works/pi-ai" specifier
// to pi-ai's compat entrypoint, which re-exports `openAICompletionsApi`. Subpaths
// other than /compat, /oauth and /providers/all are NOT aliased, so the bare
// import is the only form that resolves both inside pi and in this package's
// tsconfig `paths` mirror. Everything else lives in Node-loadable modules.
import { openAICompletionsApi } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { PROVIDER_ID } from "./catalog.ts";
import { applyWriterRewrite } from "./errors.ts";
import { buildWriterProvider } from "./provider.ts";

export default function (pi: ExtensionAPI) {
  pi.registerProvider(buildWriterProvider(openAICompletionsApi()));

  // Rewrite the error bubble so the user reads a sentence instead of an escaped
  // JSON envelope, and so an overflow-shaped rejection carries the marker pi's
  // auto-compaction looks for. Guarded on the MESSAGE's provider (not ctx.model,
  // which can be stale or belong to another provider).
  pi.on("message_end", (event) => {
    const message = event.message;
    if (message.role !== "assistant") return;
    if (message.stopReason !== "error") return;
    if (message.provider !== PROVIDER_ID) return;

    const rewritten = applyWriterRewrite(message.errorMessage ?? "");
    if (!rewritten) return;
    return { message: { ...message, errorMessage: rewritten } };
  });
}