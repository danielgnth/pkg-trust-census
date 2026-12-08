/**
 * Every cached response a trace cites: present in the manifest and on disk, SHA-256 matching,
 * owned by the signal's package, valid against its endpoint schema, and resolving each traced
 * field to the traced value.
 */

import { createHash } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { CacheEntry, FieldTrace } from "../../types.ts";
import type { ErrorLog } from "./errors.ts";
import { parseFieldPathSegments, resolveFieldIndependent, splitDecoder } from "./fields.ts";
import type { CompiledSchemas } from "./schemas.ts";
import type { TraceRef } from "./signals.ts";
import { INDEPENDENT_WIRE_PARSERS } from "./wire.ts";

/** Computed here rather than imported from the cache module whose digests are being checked. */
const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * Where a payload lies when the cache was moved: payloads sit at
 * `<cache>/<ecosystem>/<package slug>/<url hash>.json.gz`, and manifests written by `fetch` name
 * them from the working directory, so the last three segments are resolved against the override.
 */
const movedPayloadPath = (cacheDir: string, entryPath: string): string =>
  join(cacheDir, ...entryPath.split(/[\\/]/).slice(-3));

/**
 * Whole-package version listings: a release signal's trace into one must cite the record of that
 * release (`versions[i]` on crates.io, `[i]` on RubyGems), read from the parsed body.
 */
const LISTING_VERSION: Record<string, (parsed: unknown, segs: Array<string | number>) => unknown> = {
  "crates.versions_page": (parsed, segs) =>
    segs[0] === "versions" && typeof segs[1] === "number"
      ? (parsed as { versions?: Array<{ num?: unknown }> } | null)?.versions?.[segs[1]]?.num
      : undefined,
  "rubygems.versions": (parsed, segs) =>
    typeof segs[0] === "number" ? (parsed as Array<{ number?: unknown }> | null)?.[segs[0]]?.number : undefined,
};

export interface PayloadCounts {
  uniqueResponsesVerified: number;
  schemasValidated: number;
  decodedPayloadsValidated: number;
}

export async function checkPayloads(opts: {
  tracesByCacheKey: ReadonlyMap<string, readonly TraceRef[]>;
  manifest: ReadonlyMap<string, CacheEntry>;
  /** Set when the cache was moved: manifest paths are then resolved relative to it. */
  cacheDirOverride: string | undefined;
  schemas: CompiledSchemas;
  log: ErrorLog;
}): Promise<PayloadCounts> {
  const counts: PayloadCounts = { uniqueResponsesVerified: 0, schemasValidated: 0, decodedPayloadsValidated: 0 };
  for (const [cacheKey, refs] of opts.tracesByCacheKey) {
    const entry = opts.manifest.get(cacheKey);
    if (!entry) {
      opts.log.push(`cacheKey "${cacheKey}" missing from manifest.jsonl`);
      continue;
    }
    const body = await readVerifiedBody(entry, cacheKey, opts.cacheDirOverride, opts.log);
    if (body === null) continue;
    counts.uniqueResponsesVerified++;

    const byEndpoint = new Map<string, TraceRef[]>();
    for (const ref of refs) {
      checkOwnership(entry, cacheKey, ref, body.sha, opts.log);
      const group = byEndpoint.get(ref.trace.endpointId);
      if (group) group.push(ref);
      else byEndpoint.set(ref.trace.endpointId, [ref]);
    }
    for (const [endpointId, endpointRefs] of byEndpoint) {
      checkEndpointTraces({ endpointId, refs: endpointRefs, entry, cacheKey, text: body.text, counts, ...opts });
    }
  }
  return counts;
}

/** The gunzipped body, or null (logged) when the file is missing or its SHA-256 differs. */
async function readVerifiedBody(
  entry: CacheEntry,
  cacheKey: string,
  cacheDirOverride: string | undefined,
  log: ErrorLog,
): Promise<{ text: string; sha: string } | null> {
  const path = cacheDirOverride ? movedPayloadPath(cacheDirOverride, entry.path) : entry.path;
  const gz = Bun.file(path);
  if (!(await gz.exists())) {
    log.push(`cached payload missing on disk: ${path}`);
    return null;
  }
  let text: string;
  try {
    text = new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await gz.arrayBuffer())));
  } catch (err) {
    log.push(`cached payload is not valid gzip: ${path} (${err instanceof Error ? err.message : String(err)})`);
    return null;
  }
  const sha = sha256(text);
  if (sha !== entry.sha256) {
    log.push(`SHA-256 mismatch on disk for ${cacheKey}: expected ${entry.sha256}, got ${sha}`);
    return null;
  }
  return { text, sha };
}

/** The response belongs to the signal's ecosystem and package, and the trace's digest and status match it. */
function checkOwnership(entry: CacheEntry, cacheKey: string, { signal, trace }: TraceRef, sha: string, log: ErrorLog): void {
  if (entry.ecosystem !== signal.ecosystem) {
    log.push(`witness ecosystem mismatch on ${cacheKey}: manifest=${entry.ecosystem}, signal=${signal.ecosystem}`);
  }
  if (entry.package !== signal.package) {
    log.push(`witness package mismatch on ${cacheKey}: manifest=${entry.package}, signal=${signal.package}`);
  }
  if (trace.sha256 !== sha) {
    log.push(`trace sha256 mismatch for ${cacheKey}: trace=${trace.sha256}, disk=${sha}`);
  }
  if (trace.httpStatus !== entry.httpStatus) {
    log.push(`trace status mismatch for ${cacheKey}: trace=${trace.httpStatus}, manifest=${entry.httpStatus}`);
  }
}

/** Schema-validates one response as one endpoint, then resolves each of its traced fields. */
function checkEndpointTraces(o: {
  endpointId: string;
  refs: readonly TraceRef[];
  entry: CacheEntry;
  cacheKey: string;
  text: string;
  counts: PayloadCounts;
  schemas: CompiledSchemas;
  log: ErrorLog;
}): void {
  const { endpointId, entry, cacheKey, schemas, log } = o;
  const spec = schemas.registry[endpointId];
  if (!spec || spec.kind !== "http") {
    log.push(`endpoint "${endpointId}" missing from endpoints.schema.json`);
    return;
  }
  if (spec.acceptStatuses && !spec.acceptStatuses.includes(entry.httpStatus)) {
    log.push(`status ${entry.httpStatus} not in acceptStatuses for ${endpointId}`);
  }

  let parsed: unknown = null;
  if (entry.httpStatus === 200) {
    try {
      if (spec.wireFormat === "json" || spec.wireFormat === "head-headers") {
        parsed = JSON.parse(o.text);
      } else {
        const project = INDEPENDENT_WIRE_PARSERS[endpointId];
        if (!project) {
          log.push(`no independent wire parser registered for ${endpointId}`);
          return;
        }
        parsed = project(o.text);
      }
    } catch (err) {
      log.push(`failed to parse ${endpointId} (${cacheKey}): ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    const validate = schemas.endpoints.get(endpointId);
    if (!validate) {
      log.push(`no compiled AJV schema for ${endpointId}`);
      return;
    }
    if (!validate(parsed)) {
      log.push(`AJV schema validation failed for ${endpointId} (${cacheKey}): ${schemas.ajv.errorsText(validate.errors)}`);
      return;
    }
    o.counts.schemasValidated++;
  }

  const listed = LISTING_VERSION[endpointId];
  for (const { signal, trace: t } of o.refs) {
    if (listed && signal.scope === "release" && signal.version) {
      let version: unknown;
      try {
        version = listed(parsed, parseFieldPathSegments(splitDecoder(t.field).outer));
      } catch {
        version = undefined; // the malformed path is reported when the field is resolved below
      }
      if (version !== undefined && version !== signal.version) {
        log.push(
          `${signal.ecosystem}/${signal.package}@${signal.version} ${signal.signal}: ${endpointId} trace '${t.field}' cites the record of ${JSON.stringify(version)}`,
        );
      }
    }
    const actual = resolveFieldIndependent(
      parsed,
      entry.httpStatus,
      t.field,
      endpointId,
      schemas.decoders,
      schemas.ajv,
      log.push,
      () => void o.counts.decodedPayloadsValidated++,
    );
    if (!isDeepStrictEqual(actual, t.value)) {
      log.push(
        `field value mismatch on ${endpointId} (${cacheKey}) field '${t.field}': trace=${JSON.stringify(t.value)}, actual=${JSON.stringify(actual)}`,
      );
    }
  }
}
