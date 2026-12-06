/**
 * Live model discovery: `GET /v1/models` layered additively over the curated
 * catalog.
 *
 * The listing on this gateway is NARROWER than the service: it advertises exactly
 * one id (`writer-agent-llm`) while four ids answer real generations. That is the
 * worst case for a "trust the listing" design and the best case for the house
 * pattern — a curated baseline with an unknowns-only overlay — because the
 * baseline is the truth and the overlay can only ever add.
 *
 * `fetchModels` is awaited by pi during refresh and sometimes during startup, so
 * it never throws: any failure degrades to "static catalog", never to a broken
 * provider.
 */

import { isKnownId, unknownModelToModel, type WriterModel } from "./models.ts";

/** The shape `GET /v1/models` returns on this gateway. */
interface ModelsResponse {
  models?: Array<{ id?: unknown; name?: unknown }>;
}

interface FetchLike {
  (input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }): Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
  }>;
}

export interface DiscoveryContext {
  signal?: AbortSignal;
  credential?: { type: string; key?: string; apiKey?: string };
}

const DISCOVERY_TIMEOUT_MS = 8_000;

function keyFrom(context: DiscoveryContext | undefined, env: (name: string) => string | undefined): string | undefined {
  const auth = context?.credential;
  if (auth && auth.type === "api_key") {
    const fromCredential = (auth.key ?? auth.apiKey ?? "").trim();
    if (fromCredential) return fromCredential;
  }
  const fromEnv = env("WRITER_API_KEY")?.trim();
  return fromEnv ? fromEnv : undefined;
}

/**
 * Never throws. Returns only ids the curated catalog has not already decided
 * about (registered or deliberately excluded), alias-normalised, so a refresh
 * can neither re-add another spelling of a known id nor re-add an excluded one.
 */
export async function fetchWriterModels(
  baseUrl: string,
  context?: DiscoveryContext,
  env: (name: string) => string | undefined = (name) => process.env?.[name],
  fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
  timeoutMs: number = DISCOVERY_TIMEOUT_MS,
): Promise<WriterModel[]> {
  const apiKey = keyFrom(context, env);
  if (!apiKey) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const forwardAbort = () => controller.abort();
  context?.signal?.addEventListener("abort", forwardAbort);

  try {
    const response = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    if (!response.ok) return [];
    const body = (await response.json()) as ModelsResponse;
    if (!body || !Array.isArray(body.models)) return [];

    const discovered: WriterModel[] = [];
    const seen = new Set<string>();
    for (const row of body.models) {
      if (!row || typeof row.id !== "string") continue;
      const id = row.id.trim();
      if (!id || seen.has(id) || isKnownId(id)) continue;
      seen.add(id);
      discovered.push(unknownModelToModel(id, baseUrl));
    }
    return discovered;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    context?.signal?.removeEventListener("abort", forwardAbort);
  }
}