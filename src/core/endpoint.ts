/**
 * Layer 2: Endpoint contract system (`defineEndpoint`, `ValidatedResponse`, `EndpointPort`)
 * and automatic JSON Schema (Draft 2020-12) registry export.
 *
 * Reading a field through `ValidatedResponse.field(...)` or `.decoded(...)` extracts the
 * value and builds its `FieldTrace` in the same call, making trace drift impossible.
 */

import { z } from "zod";
import type { EcosystemId, FetchResult, FieldTrace } from "../types.ts";

export type WireFormat = "json" | "head-headers" | "xml" | "html" | "text";

export interface DecoderSpec<Out extends Record<string, unknown>> {
  schema: z.ZodType<Out>;
  decode: (raw: string | null | undefined) => Out | null;
  description?: string;
}

export type DecoderMap = Record<string, DecoderSpec<any>>;

export interface EndpointRequest {
  url: string;
  method?: "GET" | "HEAD";
  headers?: Record<string, string>;
  acceptStatuses?: number[];
}

export interface EndpointDescriptor<
  Params = void,
  Schema extends z.ZodTypeAny = z.ZodTypeAny,
  Decoders extends DecoderMap = Record<never, never>,
> {
  readonly id: string;
  readonly source: string;
  readonly method: "GET" | "HEAD";
  readonly urlTemplate: string;
  readonly wireFormat: WireFormat;
  readonly wireNote?: string;
  readonly wireProject?: (rawBody: string) => unknown;
  readonly acceptStatuses: readonly number[];
  readonly schema: Schema;
  readonly decoders?: Decoders;
  request(params: Params): EndpointRequest;
}

export interface BigQueryEndpointDescriptor<RowSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  readonly id: string;
  readonly source: string;
  readonly dataset: string;
  readonly sql: string;
  readonly description: string;
  readonly rowSchema: RowSchema;
}

/**
 * A URL read from a registry response (a provenance link, a next-page link) before it is fetched:
 * it must be HTTPS on the endpoint's own host. Otherwise a malformed or hostile response could
 * send the client to any host, outside that host's declared pacing, carrying our User-Agent.
 */
export function requireHttpsOn(url: string, host: string, endpointId: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${endpointId}: not a URL: ${url}`);
  }
  if (parsed.protocol !== "https:" || parsed.host !== host) {
    throw new Error(`${endpointId}: refusing ${url} (expected https://${host}/...)`);
  }
  return url;
}

/** A query string read from a response, appended to a fixed path: it must start the query. */
export function requireQuery(query: string, endpointId: string): string {
  if (query !== "" && (!query.startsWith("?") || /[#\s]/.test(query))) {
    throw new Error(`${endpointId}: refusing query ${JSON.stringify(query)}`);
  }
  return query;
}

const HTTP_ENDPOINTS = new Map<string, EndpointDescriptor<any, any, any>>();
const BQ_ENDPOINTS = new Map<string, BigQueryEndpointDescriptor<any>>();

export function defineEndpoint<
  Params,
  Schema extends z.ZodTypeAny,
  Decoders extends DecoderMap = Record<never, never>,
>(spec: {
  id: string;
  source: EndpointDescriptor["source"];
  method: "GET" | "HEAD";
  urlTemplate: string;
  wireFormat: WireFormat;
  wireNote?: string;
  wireProject?: (rawBody: string) => unknown;
  acceptStatuses?: readonly number[];
  schema: Schema;
  decoders?: Decoders;
  request: (params: Params) => Omit<EndpointRequest, "method"> & { method?: "GET" | "HEAD" };
}): EndpointDescriptor<Params, Schema, Decoders> {
  const acceptStatuses = spec.acceptStatuses ?? [200, 404];
  const descriptor: EndpointDescriptor<Params, Schema, Decoders> = {
    ...spec,
    acceptStatuses,
    request: (params: Params) => ({
      method: spec.method,
      acceptStatuses: [...acceptStatuses],
      ...spec.request(params),
    }),
  };
  HTTP_ENDPOINTS.set(spec.id, descriptor);
  return descriptor;
}

export function defineBigQueryEndpoint<RowSchema extends z.ZodTypeAny>(
  spec: BigQueryEndpointDescriptor<RowSchema>,
): BigQueryEndpointDescriptor<RowSchema> {
  BQ_ENDPOINTS.set(spec.id, spec);
  return spec;
}

export function getRegisteredEndpoint(id: string): EndpointDescriptor<any, any, any> | undefined {
  return HTTP_ENDPOINTS.get(id);
}

/** Exports all registered HTTP and BigQuery endpoint schemas as JSON Schema (Draft 2020-12). */
export function exportEndpointSchemas(): Record<string, unknown> {
  const http = Object.fromEntries(
    [...HTTP_ENDPOINTS.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([id, ep]) => [
        id,
        {
          kind: "http",
          source: ep.source,
          method: ep.method,
          urlTemplate: ep.urlTemplate,
          wireFormat: ep.wireFormat,
          ...(ep.wireNote ? { wireNote: ep.wireNote } : {}),
          acceptStatuses: ep.acceptStatuses,
          jsonSchema: z.toJSONSchema(ep.schema),
          ...(ep.decoders
            ? {
                decoders: Object.fromEntries(
                  (Object.entries(ep.decoders) as Array<[string, DecoderSpec<any>]>).map(([name, dec]) => [
                    name,
                    {
                      ...(dec.description ? { description: dec.description } : {}),
                      jsonSchema: z.toJSONSchema(dec.schema),
                    },
                  ]),
                ),
              }
            : {}),
        },
      ]),
  );
  const bigquery = Object.fromEntries(
    [...BQ_ENDPOINTS.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([id, bq]) => [
        id,
        {
          kind: "bigquery",
          source: bq.source,
          dataset: bq.dataset,
          description: bq.description,
          sql: bq.sql.trim(),
          rowJsonSchema: z.toJSONSchema(bq.rowSchema),
        },
      ]),
  );
  return { ...http, ...bigquery };
}

// ---------------------------------------------------------------------------
// Canonical Bijective Field-Path Formatting
// ---------------------------------------------------------------------------

const SIMPLE_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export function formatFieldPath(segments: ReadonlyArray<string | number>): string {
  if (segments.length === 0) return "$body";
  let out = "";
  for (const [i, seg] of segments.entries()) {
    if (typeof seg === "number") {
      out += `[${seg}]`;
    } else if (SIMPLE_IDENT.test(seg)) {
      out += i === 0 ? seg : `.${seg}`;
    } else {
      out += `[${JSON.stringify(seg)}]`;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Validated Response Wrapper & Hexagonal EndpointPort
// ---------------------------------------------------------------------------

export type Validated<E> = E extends EndpointDescriptor<any, infer S, infer D>
  ? ValidatedResponse<z.output<S>, D>
  : never;

export class ValidatedResponse<T, Decoders extends DecoderMap = Record<never, never>> {
  constructor(
    readonly endpointId: string,
    readonly cacheKey: string,
    readonly httpStatus: number,
    readonly sha256: string,
    readonly data: T | null,
    private readonly decoders?: Decoders,
  ) {}

  get ok(): boolean {
    return this.httpStatus === 200 && this.data !== null;
  }

  /** Reads `data[p0][p1]...` and returns both its value and its `FieldTrace`. */
  field<V = unknown>(...path: Array<string | number>): { value: V | undefined; trace: FieldTrace } {
    let cur: unknown = this.data;
    for (const seg of path) {
      if (cur == null || typeof cur !== "object") {
        cur = undefined;
        break;
      }
      // Own properties only: `constructor` or `__proto__` must not resolve to Object.prototype.
      cur = Object.hasOwn(cur, seg) ? (cur as Record<string | number, unknown>)[seg] : undefined;
    }
    return {
      value: cur as V | undefined,
      trace: {
        endpointId: this.endpointId,
        cacheKey: this.cacheKey,
        httpStatus: this.httpStatus,
        sha256: this.sha256,
        field: formatFieldPath(path),
        value: cur === undefined ? null : cur,
      },
    };
  }

  /** Decodes a base64 field using a registered decoder (`fulcio`, `slsa`) and traces sub-fields. */
  decoded<K extends keyof Decoders & string>(
    decoderName: K,
    ...path: Array<string | number>
  ): {
    raw: string | undefined;
    data: ReturnType<Decoders[K]["decode"]>;
    rawTrace: FieldTrace;
    trace: <F extends keyof NonNullable<ReturnType<Decoders[K]["decode"]>> & string>(
      subField: F,
    ) => FieldTrace;
  } {
    const spec = this.decoders?.[decoderName];
    if (!spec) throw new Error(`endpoint ${this.endpointId} has no decoder "${decoderName}"`);
    const rawField = this.field<string>(...path);
    const decoded = typeof rawField.value === "string" ? spec.decode(rawField.value) : null;
    let validated: unknown = null;
    if (decoded !== null) {
      const parsed = spec.schema.safeParse(decoded);
      if (!parsed.success) {
        throw new Error(
          `${this.endpointId} ${rawField.trace.field}#${decoderName}: decoded value fails its schema: ${parsed.error.message}`,
        );
      }
      validated = parsed.data;
    }
    return {
      raw: rawField.value,
      data: validated as ReturnType<Decoders[K]["decode"]>,
      rawTrace: rawField.trace,
      trace: (subField) => ({
        endpointId: this.endpointId,
        cacheKey: this.cacheKey,
        httpStatus: this.httpStatus,
        sha256: this.sha256,
        field: `${rawField.trace.field}#${decoderName}.${subField}`,
        value: validated ? ((validated as Record<string, unknown>)[subField] ?? null) : null,
      }),
    };
  }

  /** Records the HTTP status code itself as the observed field (e.g. `HEAD .pom.asc` -> 200 vs 404). */
  statusTrace(): FieldTrace {
    return {
      endpointId: this.endpointId,
      cacheKey: this.cacheKey,
      httpStatus: this.httpStatus,
      sha256: this.sha256,
      field: "$httpStatus",
      value: this.httpStatus,
    };
  }
}

/** Parses and Zod-validates a raw `FetchResult` against `endpoint`. */
export function parseEndpointResult<
  Params,
  Schema extends z.ZodTypeAny,
  Decoders extends DecoderMap,
>(
  endpoint: EndpointDescriptor<Params, Schema, Decoders>,
  res: FetchResult,
): ValidatedResponse<z.output<Schema>, Decoders> {
  if (!endpoint.acceptStatuses.includes(res.status)) {
    throw new Error(`unexpected HTTP ${res.status} for ${endpoint.id} (${res.entry.url})`);
  }
  if (res.status !== 200) {
    return new ValidatedResponse<z.output<Schema>, Decoders>(
      endpoint.id,
      res.entry.url,
      res.status,
      res.entry.sha256,
      null,
      endpoint.decoders,
    );
  }

  let rawData: unknown;
  if (endpoint.wireFormat === "json" || endpoint.wireFormat === "head-headers") {
    try {
      rawData = JSON.parse(res.body);
    } catch (err) {
      throw new Error(
        `invalid JSON for ${endpoint.id} (${res.entry.url}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    if (!endpoint.wireProject) {
      throw new Error(`endpoint ${endpoint.id} (${endpoint.wireFormat}) requires wireProject`);
    }
    rawData = endpoint.wireProject(res.body);
  }

  const parsed = endpoint.schema.safeParse(rawData);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new Error(`schema validation failed for ${endpoint.id} (${res.entry.url}): ${detail}`);
  }

  return new ValidatedResponse(
    endpoint.id,
    res.entry.url,
    res.status,
    res.entry.sha256,
    parsed.data,
    endpoint.decoders,
  );
}

/** Cache-manifest `package` of reads that rank a whole registry rather than one package. */
export const RANKING_CACHE_KEY = "_ranking";

export interface PortContext {
  ecosystem: EcosystemId;
  package: string;
}

/**
 * Hexagonal outbound port: the ONLY way registry plug-ins read external data.
 */
export interface EndpointPort {
  read<Params, Schema extends z.ZodTypeAny, Decoders extends DecoderMap>(
    endpoint: EndpointDescriptor<Params, Schema, Decoders>,
    params: Params,
    ctx: PortContext,
  ): Promise<ValidatedResponse<z.output<Schema>, Decoders>>;
}
