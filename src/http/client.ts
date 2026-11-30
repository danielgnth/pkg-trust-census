/**
 * Layer 1 HTTP client (Bun `fetch` via ky), host-paced retries, content-addressed caching,
 * and `LiveCachingPort`, the network + cache `EndpointPort` (used only in `rank` and `fetch`).
 * The offline ports (`OfflineReplayPort`, `FixturePort`) live in `replay.ts`, so offline
 * stages never load ky.
 *
 * The client holds no host table of its own: per-host pacing is declared by each plug-in
 * (`RegistryPlugin.hosts`) and provider, and collected by `pipeline/shared/hosts.ts`.
 */

import ky, { HTTPError } from "ky";
import { createHash } from "node:crypto";
import { mkdir, rename } from "node:fs/promises";
import { dirname } from "node:path";
import type { z } from "zod";
import {
  parseEndpointResult,
  type DecoderMap,
  type EndpointDescriptor,
  type EndpointPort,
  type PortContext,
  type ValidatedResponse,
} from "../core/endpoint.ts";
import type { BulkFile, EcosystemId, FetchResult } from "../types.ts";
import { ResponseCache } from "./cache.ts";
import { cacheKey } from "./replay.ts";
import {
  defaultRateLimit,
  HostLimiter,
  RateLimitedError,
  RETRYABLE,
  type HostPolicy,
  type RateLimitOptions,
} from "./limiter.ts";

export { RateLimitedError, type HostPolicy } from "./limiter.ts";
export { CacheMissError, cacheKey, FixturePort, OfflineReplayPort } from "./replay.ts";
export type { BulkFile };

/** Anything shaped like `fetch` for a single `Request`; tests inject one to avoid the network. */
export type FetchFn = (request: Request) => Promise<Response>;

const defaultFetch: FetchFn = (request) => fetch(request, { redirect: "follow" });

export const TOOL_VERSION = "0.2.0";

export const USER_AGENT =
  process.env.PKG_TRUST_UA ??
  `pkg-trust-census/${TOOL_VERSION} (SSCS Seminar WiSe 26/27; ` +
    `+https://github.com/danielgnth/pkg-trust-census` +
    (process.env.PKG_TRUST_CONTACT ? `; ${process.env.PKG_TRUST_CONTACT}` : "") +
    ")";

const RETRY_CEILING = 100;

/** Pacing for a host no plug-in or provider declares (tests, local servers). */
export const DEFAULT_POLICY: HostPolicy = { rps: 4, concurrency: 4 };


export interface RequestOptions {
  ecosystem: EcosystemId;
  package: string;
  headers?: Record<string, string> | undefined;
  method?: "GET" | "HEAD" | undefined;
  force?: boolean | undefined;
  acceptStatuses?: number[] | undefined;
}


export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of Bun.file(path).stream()) hash.update(chunk);
  return hash.digest("hex");
}


const HEAD_HEADERS = ["last-modified", "content-length", "etag"];

function headBody(headers: Headers): string {
  const kept: Record<string, string> = {};
  for (const h of HEAD_HEADERS) {
    const v = headers.get(h);
    if (v !== null) kept[h] = v;
  }
  return JSON.stringify(kept);
}

export class HttpClient {
  readonly cache: ResponseCache;
  #fetch: FetchFn;
  #ky: typeof ky;
  #policies: Record<string, HostPolicy>;
  #rateLimit: RateLimitOptions;
  #onEvent: ((message: string) => void) | undefined;
  #limiters = new Map<string, HostLimiter>();

  stats = { fetched: 0, cacheHits: 0, retries: 0, errors: 0 };

  constructor(
    opts: {
      cache?: ResponseCache;
      maxRetries?: number;
      fetch?: FetchFn;
      /** Per-host pacing; live stages pass `hostPolicies()`. Undeclared hosts get `DEFAULT_POLICY`. */
      policies?: Record<string, HostPolicy>;
      rateLimit?: Partial<RateLimitOptions>;
      onEvent?: (message: string) => void;
    } = {},
  ) {
    this.cache = opts.cache ?? new ResponseCache();
    this.#fetch = opts.fetch ?? defaultFetch;
    this.#policies = { ...opts.policies };
    this.#rateLimit = { ...defaultRateLimit(), ...opts.rateLimit };
    this.#onEvent = opts.onEvent;
    const maxRetries = opts.maxRetries ?? 4;
    this.#ky = ky.create({
      fetch: (request) => this.#paced(request),
      headers: { "User-Agent": USER_AGENT },
      timeout: 120_000,
      retry: {
        limit: RETRY_CEILING,
        statusCodes: RETRYABLE,
        methods: ["get", "head"],
        delay: (attempt) => 1000 * 2 ** (attempt - 1),
        backoffLimit: 30_000,
        maxRetryAfter: this.#rateLimit.patienceMs,
        jitter: (d) => d + Math.random() * 250,
        retryOnTimeout: true,
        shouldRetry: ({ error, retryCount }) => {
          if (error instanceof RateLimitedError) return false;
          if (error instanceof HTTPError && error.response.status === 429) {
            return !this.#limiter(new URL(error.request.url).host).givenUp;
          }
          if (retryCount > maxRetries) return false;
          return error instanceof HTTPError ? undefined : true;
        },
      },
    });
  }

  #limiter(host: string): HostLimiter {
    let l = this.#limiters.get(host);
    if (!l) {
      const policy = this.#policies[host];
      if (!policy && Object.keys(this.#policies).length > 0) {
        this.#onEvent?.(`${host}: no declared host policy, using ${DEFAULT_POLICY.rps} req/s`);
      }
      l = new HostLimiter(host, policy ?? DEFAULT_POLICY, this.#rateLimit, this.#onEvent);
      this.#limiters.set(host, l);
    }
    return l;
  }

  async #paced(request: Request): Promise<Response> {
    const limiter = this.#limiter(new URL(request.url).host);
    const res = await limiter.run(() => this.#fetch(request));
    limiter.observe(res.status, res.headers.get("retry-after"));
    return res;
  }

  #failure(url: string, attempts: number, err: unknown): Error {
    if (err instanceof RateLimitedError) return err;
    const limiter = this.#limiter(new URL(url).host);
    if (err instanceof HTTPError && err.response.status === 429 && limiter.givenUp) {
      return limiter.error();
    }
    const reason =
      err instanceof HTTPError
        ? `HTTP ${err.response.status}`
        : err instanceof Error
          ? err.message
          : String(err);
    return new Error(`fetch failed after ${attempts} attempts: ${url}: ${reason}`);
  }

  async get(url: string, opts: RequestOptions): Promise<FetchResult> {
    const key = cacheKey(url, opts.method);
    if (!opts.force) {
      const hit = await this.cache.get(key);
      if (hit) {
        this.stats.cacheHits++;
        return { url, status: hit.entry.httpStatus, body: hit.body, fromCache: true, entry: hit.entry };
      }
    }

    // An endpoint's own list wins: forcing 404 in would cache a status it rejects.
    const accept = new Set(opts.acceptStatuses ?? [200, 404]);
    let attempts = 1;
    let res: Response;
    try {
      res = await this.#ky(url, {
        method: opts.method ?? "GET",
        headers: opts.headers,
        throwHttpErrors: (status) => !accept.has(status),
        hooks: {
          beforeRetry: [
            () => {
              attempts++;
              this.stats.retries++;
            },
          ],
        },
      });
    } catch (err) {
      this.stats.errors++;
      if (err instanceof HTTPError && !RETRYABLE.includes(err.response.status)) {
        throw new Error(`unexpected HTTP ${err.response.status} for ${url}`);
      }
      throw this.#failure(url, attempts, err);
    }

    const body = opts.method === "HEAD" ? headBody(res.headers) : await res.text();
    this.stats.fetched++;
    const entry = await this.cache.put({
      url: key,
      body,
      httpStatus: res.status,
      ecosystem: opts.ecosystem,
      package: opts.package,
    });
    return { url, status: res.status, body, fromCache: false, entry };
  }

  async request(url: string, opts: { headers?: Record<string, string> } = {}): Promise<Response> {
    let attempts = 1;
    try {
      return await this.#ky(url, {
        headers: opts.headers,
        hooks: { beforeRetry: [() => void (attempts++, this.stats.retries++)] },
      });
    } catch (err) {
      this.stats.errors++;
      throw this.#failure(url, attempts, err);
    }
  }

  async download(
    url: string,
    dest: string,
    opts: { headers?: Record<string, string> } = {},
  ): Promise<BulkFile> {
    const sidecar = Bun.file(`${dest}.json`);
    if ((await sidecar.exists()) && (await Bun.file(dest).exists())) {
      // A sidecar cut short by a crash reads as absent: the file is downloaded again.
      const known = (await sidecar.json().catch(() => null)) as BulkFile | null;
      if (known?.url === url && (await sha256File(dest)) === known.sha256) return { ...known, path: dest };
    }
    await mkdir(dirname(dest), { recursive: true });
    const partial = `${dest}.partial`;
    const fetchedAt = new Date().toISOString();
    const res = await this.request(url, opts);
    if (!res.body) throw new Error(`empty body: ${url}`);
    const sink = Bun.file(partial).writer();
    for await (const chunk of res.body) sink.write(chunk);
    await sink.end();
    await rename(partial, dest);
    this.stats.fetched++;
    const file: BulkFile = {
      url,
      sha256: await sha256File(dest),
      bytes: Bun.file(dest).size,
      fetchedAt,
      path: dest,
    };
    await Bun.write(`${dest}.json.partial`, JSON.stringify(file, null, 2) + "\n");
    await rename(`${dest}.json.partial`, `${dest}.json`);
    return file;
  }

  flush(): Promise<void> {
    return this.cache.flush();
  }
}

// ---------------------------------------------------------------------------
// Hexagonal EndpointPort Implementations
// ---------------------------------------------------------------------------

/** Live network + response-cache port (used during `rank` and `fetch`). */
export class LiveCachingPort implements EndpointPort {
  constructor(readonly http: HttpClient) {}

  async read<Params, Schema extends z.ZodTypeAny, Decoders extends DecoderMap>(
    endpoint: EndpointDescriptor<Params, Schema, Decoders>,
    params: Params,
    ctx: PortContext,
  ): Promise<ValidatedResponse<z.output<Schema>, Decoders>> {
    const req = endpoint.request(params);
    const res = await this.http.get(req.url, {
      ecosystem: ctx.ecosystem,
      package: ctx.package,
      method: req.method ?? endpoint.method,
      headers: req.headers,
      acceptStatuses: req.acceptStatuses ?? [...endpoint.acceptStatuses],
    });
    return parseEndpointResult(endpoint, res);
  }
}
