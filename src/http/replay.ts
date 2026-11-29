/**
 * The offline `EndpointPort`s, with no network dependency:
 *  - `OfflineReplayPort`: strict read-only replay of a snapshot's response cache (`extract`)
 *  - `FixturePort`: an in-memory map for fast deterministic unit tests
 * and `cacheKey`, the manifest key every port (live or offline) reads and writes under.
 */

import type { z } from "zod";
import {
  parseEndpointResult,
  type DecoderMap,
  type EndpointDescriptor,
  type EndpointPort,
  type PortContext,
  type ValidatedResponse,
} from "../core/endpoint.ts";
import type { FetchResult } from "../types.ts";
import { sha256, type ResponseCache } from "./cache.ts";

/** The manifest key of a request: the URL, prefixed for HEAD, plus the body digest for POST. */
export function cacheKey(
  url: string,
  method: "GET" | "HEAD" | "POST" = "GET",
  body?: string,
): string {
  if (method === "HEAD") return `HEAD ${url}`;
  if (method === "POST") return `POST ${url} ${sha256(body ?? "")}`;
  return url;
}

export class CacheMissError extends Error {
  constructor(readonly key: string) {
    super(`not in cache: ${key} — run \`fetch\` first`);
    this.name = "CacheMissError";
  }
}

/** Strict offline cache-only port (used during `extract`; never touches the network). */
export class OfflineReplayPort implements EndpointPort {
  constructor(readonly cache: ResponseCache) {}

  async read<Params, Schema extends z.ZodTypeAny, Decoders extends DecoderMap>(
    endpoint: EndpointDescriptor<Params, Schema, Decoders>,
    params: Params,
    ctx: PortContext,
  ): Promise<ValidatedResponse<z.output<Schema>, Decoders>> {
    const req = endpoint.request(params);
    const key = cacheKey(req.url, req.method ?? endpoint.method);
    const hit = await this.cache.get(key);
    if (!hit) throw new CacheMissError(key);
    return parseEndpointResult(endpoint, {
      url: req.url,
      status: hit.entry.httpStatus,
      body: hit.body,
      fromCache: true,
      entry: hit.entry,
    });
  }
}

/** In-memory deterministic port for golden unit tests (no disk or network). */
export class FixturePort implements EndpointPort {
  #entries = new Map<string, { status: number; body: string }>();

  constructor(initial?: Record<string, { status?: number; body: string } | string>) {
    for (const [k, v] of Object.entries(initial ?? {})) {
      if (typeof v === "string") this.#entries.set(k, { status: 200, body: v });
      else this.#entries.set(k, { status: v.status ?? 200, body: v.body });
    }
  }

  set(key: string, body: string, status = 200): this {
    this.#entries.set(key, { status, body });
    return this;
  }

  async read<Params, Schema extends z.ZodTypeAny, Decoders extends DecoderMap>(
    endpoint: EndpointDescriptor<Params, Schema, Decoders>,
    params: Params,
    ctx: PortContext,
  ): Promise<ValidatedResponse<z.output<Schema>, Decoders>> {
    const req = endpoint.request(params);
    const key = cacheKey(req.url, req.method ?? endpoint.method);
    const hit = this.#entries.get(key);
    if (!hit) throw new CacheMissError(key);
    const res: FetchResult = {
      url: req.url,
      status: hit.status,
      body: hit.body,
      fromCache: true,
      entry: {
        url: key,
        sha256: sha256(hit.body),
        bytes: Buffer.byteLength(hit.body, "utf8"),
        httpStatus: hit.status,
        fetchedAt: "2026-10-25T18:32:16.601Z",
        ecosystem: ctx.ecosystem,
        package: ctx.package,
        path: "memory",
      },
    };
    return parseEndpointResult(endpoint, res);
  }
}
