/**
 * Provider assembly.
 *
 * Split out from `index.ts` so it loads under plain Node (and `node --test`):
 * everything here resolves through pi-ai's core entrypoint. The one symbol that
 * does not — `openAICompletionsApi`, which pi's loader serves from the compat
 * entrypoint — is injected by `index.ts`.
 */

import {
  createProvider,
  envApiKeyAuth,
  type ApiKeyAuth,
  type Provider,
  type ProviderStreams,
} from "@earendil-works/pi-ai";
import { API_KEYS_URL, DEFAULT_BASE_URL, PROVIDER_ID } from "./catalog.ts";
import { fetchWriterModels } from "./discovery.ts";
import { buildModels, type WriterApi } from "./models.ts";

export const API_KEY_AUTH_NAME = "Writer API key";
export const API_KEY_ENV_VAR = "WRITER_API_KEY";
export const BASE_URL_ENV_VAR = "WRITER_BASE_URL";

type EnvReader = (name: string) => string | undefined;

const processEnv: EnvReader = (name) =>
  typeof process !== "undefined" ? process.env?.[name] : undefined;

/** Endpoint override for a proxy or a regional host. */
export function resolveBaseUrl(env: EnvReader = processEnv): string {
  const trimmed = env(BASE_URL_ENV_VAR)?.trim().replace(/\/+$/, "");
  return trimmed ? trimmed : DEFAULT_BASE_URL;
}

/**
 * Zero-inference key validation: `GET /v1/models` costs nothing and answers 200
 * for a usable key, 401 (`fail.auth`) for a dead one. Doing it during `/login`
 * rejects a bad key immediately instead of letting the first real prompt fail.
 *
 * Returns `undefined` on a transport failure — an offline login must not be
 * blocked by a probe that could not run.
 */
export async function probeWriterKey(
  baseUrl: string,
  key: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<boolean | undefined> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: controller.signal,
      });
      if (response.ok) return true;
      if (response.status === 401 || response.status === 403) return false;
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return undefined;
  }
}

export function writerApiKeyAuth(
  baseUrl: string = resolveBaseUrl(),
  fetchImpl: typeof fetch = globalThis.fetch,
): ApiKeyAuth {
  const base = envApiKeyAuth(API_KEY_AUTH_NAME, [API_KEY_ENV_VAR]);
  return {
    ...base,

    async login(interaction) {
      interaction.signal.throwIfAborted();
      interaction.notify({
        type: "info",
        message:
          "Create a Writer organization API key with the `Models` permission (Settings → API keys):",
        links: [{ url: API_KEYS_URL, label: "Writer console" }],
      });
      const entered = await interaction.prompt({
        type: "secret",
        message: API_KEY_AUTH_NAME,
        placeholder: "32-character organization key",
      });
      interaction.signal.throwIfAborted();
      const key = entered.trim();
      if (!key) throw new Error("No API key entered.");

      const accepted = await probeWriterKey(baseUrl, key, fetchImpl);
      if (accepted === false) {
        throw new Error(
          "Writer rejected that API key (HTTP 401). Check that the key belongs to this organization " +
            "and has the Models permission.",
        );
      }
      if (accepted === undefined) {
        interaction.notify({
          type: "info",
          message: "Could not reach api.writer.com to validate the key — saving it anyway.",
        });
      }
      return { type: "api_key", key };
    },

    async resolve(input) {
      const resolved = await base.resolve(input);
      const key = resolved?.auth.apiKey?.trim();
      if (!resolved || !key) return undefined;
      return { ...resolved, auth: { ...resolved.auth, apiKey: key } };
    },
  };
}

/**
 * Build the `writer` provider.
 *
 * `models` is the curated baseline and is always present. `fetchModels` layers
 * live discovery on top — additive and unknowns-only, so the narrow `GET /v1/models`
 * listing can never shrink a catalog that four ids actually serve.
 *
 * One surface is registered: `openai-completions`. `/v1/responses` answers the
 * gateway's own 404 envelope (checked 2026-12-06), and the legacy `/v1/completions`
 * endpoint exists but has no pi adapter, so there is no dormant second surface here.
 */
export function buildWriterProvider(
  api: ProviderStreams,
  baseUrl: string = resolveBaseUrl(),
): Provider<WriterApi> {
  return createProvider<WriterApi>({
    id: PROVIDER_ID,
    name: "Writer",
    baseUrl,
    auth: { apiKey: writerApiKeyAuth(baseUrl) },
    models: buildModels(baseUrl),
    fetchModels: (context) => fetchWriterModels(baseUrl, context as never),
    api: { "openai-completions": api },
  });
}