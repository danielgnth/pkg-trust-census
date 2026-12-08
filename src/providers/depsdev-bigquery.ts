/**
 * Running the deps.dev BigQuery queries declared in `depsdev.ts`: credentials, the
 * `maximumBytesBilled` guard, a stored-result cache per snapshot (`data/bigquery/<id>/`), the
 * seeded random-draw name lists (npm, Maven Central), and whole-registry attestation counts.
 */

import { BigQuery, type Job } from "@google-cloud/bigquery";
import { OAuth2Client } from "google-auth-library";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { mkdir, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { z } from "zod";
import { ACTIVITY_MONTHS, quarterBoundaries } from "../core/versions.ts";
import { dataDir } from "../data-dir.ts";
import type { BulkFile, EcosystemId, QueryStats, RegistryRow, StoredQuery } from "../types.ts";
import {
  DEPSDEV_DATASET,
  depsdevRegistryAttestationsQuery,
  depsdevSeededNamesQuery,
  depsdevSnapshotQuery,
} from "./depsdev.ts";

// ---------------------------------------------------------------------------
// 3. BigQuery Execution & Stored Query Cache
// ---------------------------------------------------------------------------

const DEFAULT_MAX_GIB = 100;

/** `PKG_TRUST_BQ_MAX_GIB` in bytes; a missing, malformed, or non-positive value means 100 GiB. */
export function maxBytesBilled(): number {
  const gib = Number(process.env.PKG_TRUST_BQ_MAX_GIB ?? DEFAULT_MAX_GIB);
  return (Number.isFinite(gib) && gib > 0 ? gib : DEFAULT_MAX_GIB) * 1024 ** 3;
}

let cachedBq: BigQuery | null = null;

async function bqClient(): Promise<BigQuery> {
  if (cachedBq) return cachedBq;
  const projectId = process.env.PKG_TRUST_GCP_PROJECT;
  if (!projectId) {
    throw new Error("set PKG_TRUST_GCP_PROJECT in .env to a Google Cloud project with BigQuery enabled");
  }
  const adc =
    process.env.GOOGLE_APPLICATION_CREDENTIALS ??
    join(homedir(), ".config", "gcloud", "application_default_credentials.json");
  if (await Bun.file(adc).exists()) return (cachedBq = new BigQuery({ projectId }));
  // A `gcloud` access token lives about an hour and comes without a refresh token, so the client
  // asks `gcloud` for a new one when it expires: a long random draw outlives the first.
  const auth = new OAuth2Client();
  auth.refreshHandler = gcloudAccessToken;
  auth.setCredentials(await gcloudAccessToken());
  return (cachedBq = new BigQuery({ projectId, authClient: auth }));
}

/** Tokens are refreshed this long before `gcloud`'s one-hour lifetime runs out. */
const GCLOUD_TOKEN_MS = 45 * 60_000;

async function gcloudAccessToken(): Promise<{ access_token: string; expiry_date: number }> {
  const proc = Bun.spawn(["gcloud", "auth", "print-access-token"], { stdout: "pipe", stderr: "pipe" });
  const token = (await new Response(proc.stdout).text()).trim();
  if ((await proc.exited) !== 0 || !token) {
    throw new Error(`no BigQuery credentials: run \`gcloud auth login\` (${(await new Response(proc.stderr).text()).trim()})`);
  }
  return { access_token: token, expiry_date: Date.now() + GCLOUD_TOKEN_MS };
}

/** A stored result, or null when missing or cut short by an interrupted write (it is then re-run). */
async function readStored<T>(path: string): Promise<T | null> {
  try {
    const file = Bun.file(path);
    return (await file.exists()) ? ((await file.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Writes beside `path` and renames over it, so a reader never sees a half-written file. */
async function writeAtomic(path: string, body: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const partial = `${path}.partial`;
  await Bun.write(partial, body);
  await rename(partial, path);
}

function plainRow(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([k, v]) => [
      k,
      v && typeof v === "object" && "value" in v && Object.keys(v).length === 1
        ? (v as { value: unknown }).value
        : v,
    ]),
  );
}

export function queryKey(sql: string, params: Record<string, unknown>, depsdevSnapshot: string | null): string {
  return createHash("sha256").update(JSON.stringify([sql, params, depsdevSnapshot])).digest("hex");
}

export function queriesDir(snapshotId: string): string {
  return join(dataDir(), "bigquery", snapshotId);
}

/** Dry-runs `sql` against the byte cap, then submits it for real. */
async function submitQuery(
  sql: string,
  params: Record<string, unknown>,
): Promise<{ job: Job; estimatedBytes: number; started: number }> {
  const bq = await bqClient();
  const [dry] = await bq.createQueryJob({ query: sql, params, dryRun: true });
  const estimatedBytes = Number(dry.metadata?.statistics?.totalBytesProcessed ?? 0);
  if (estimatedBytes > maxBytesBilled()) {
    throw new Error(`query would process ${(estimatedBytes / 1024 ** 3).toFixed(1)} GiB, over PKG_TRUST_BQ_MAX_GIB`);
  }
  const started = Date.now();
  const [job] = await bq.createQueryJob({ query: sql, params, maximumBytesBilled: String(maxBytesBilled()) });
  return { job, estimatedBytes, started };
}

async function jobStats(job: Job, estimatedBytes: number, started: number): Promise<QueryStats> {
  const [meta] = await job.getMetadata();
  const stats = meta.statistics?.query ?? {};
  return {
    estimatedBytes,
    bytesProcessed: Number(stats.totalBytesProcessed ?? 0),
    bytesBilled: Number(stats.totalBytesBilled ?? 0),
    runMs: Date.now() - started,
    ranAt: new Date(started).toISOString(),
    jobId: job.id ?? "",
  };
}

async function runQuery<T>(
  sql: string,
  params: Record<string, unknown>,
  rowSchema: z.ZodType<T>,
): Promise<{ rows: T[]; stats: QueryStats }> {
  const { job, estimatedBytes, started } = await submitQuery(sql, params);
  const [rows] = await job.getQueryResults({ autoPaginate: true });
  return {
    rows: rows.map((r) => rowSchema.parse(plainRow(r as Record<string, unknown>))),
    stats: await jobStats(job, estimatedBytes, started),
  };
}

async function startPagedQuery(
  sql: string,
  params: Record<string, unknown>,
): Promise<{ job: Job; totalRows: number; stats: QueryStats }> {
  const { job, estimatedBytes, started } = await submitQuery(sql, params);
  const [, , response] = await job.getQueryResults({ maxResults: 0, autoPaginate: false });
  return { job, totalRows: Number(response?.totalRows ?? 0), stats: await jobStats(job, estimatedBytes, started) };
}

async function readQueryPage<T>(
  job: Job,
  startIndex: number,
  size: number,
  rowSchema: z.ZodType<T>,
): Promise<T[]> {
  const [rows] = await job.getQueryResults({ startIndex: String(startIndex), maxResults: size, autoPaginate: false });
  return rows.map((r) => rowSchema.parse(plainRow(r as Record<string, unknown>)));
}

export async function storedQuery<T>(
  dir: string,
  name: string,
  endpoint: { sql: string; rowSchema: z.ZodType<T> },
  params: Record<string, unknown>,
  depsdevSnapshot: string | null,
): Promise<StoredQuery<T>> {
  const key = queryKey(endpoint.sql, params, depsdevSnapshot);
  const path = join(dir, `${name}.json`);
  const stored = await readStored<StoredQuery<T>>(path);
  if (stored?.key === key) {
    return { ...stored, rows: stored.rows.map((r) => endpoint.rowSchema.parse(r)) };
  }
  const { rows, stats } = await runQuery(
    endpoint.sql,
    { ...params, ...(depsdevSnapshot ? { snapshot: depsdevSnapshot } : {}) },
    endpoint.rowSchema,
  );
  const result: StoredQuery<T> = { key, sql: endpoint.sql, params, depsdevSnapshot, stats, rows };
  await writeAtomic(path, JSON.stringify(result, null, 2) + "\n");
  return result;
}

export async function depsdevSnapshot(snapshotId: string, asOf: Date): Promise<string> {
  const { rows } = await storedQuery(
    queriesDir(snapshotId),
    "snapshot",
    depsdevSnapshotQuery,
    { asOf: asOf.toISOString() },
    null,
  );
  if (!rows[0]?.time) throw new Error(`no deps.dev snapshot at or before ${asOf.toISOString()}`);
  return rows[0].time.replace(/(\.\d{1,6})\d*Z$/, "$1Z");
}

// ---------------------------------------------------------------------------
// 4. Seeded Random-Draw Name Lists & Whole-Registry Attestations
// ---------------------------------------------------------------------------

const NAME_PAGE_SIZE = 5000;

/** `system`: the deps.dev system name, from the plug-in's `sample.ts`; `ecosystem` names the stored file. */
export async function bigquerySeededNames(
  ecosystem: EcosystemId,
  system: string,
  ctx: { snapshotId: string; asOf: Date; seed: string; dir: string },
): Promise<{
  method: string;
  ordered: {
    listed: number;
    pages(): AsyncGenerator<string[]>;
    files(): BulkFile[];
  };
}> {
  const snapshot = await depsdevSnapshot(ctx.snapshotId, ctx.asOf);
  const params = { system, seed: ctx.seed };
  const key = queryKey(depsdevSeededNamesQuery.sql, params, snapshot);
  const path = join(ctx.dir, `${ecosystem}-depsdev-order.json`);

  interface StoredNames {
    key: string;
    sql: string;
    params: Record<string, unknown>;
    depsdevSnapshot: string;
    listed: number;
    stats: QueryStats;
    names: string[];
  }

  let stored = await readStored<StoredNames>(path);
  if (stored?.key !== key) stored = null;
  let job: Job | null = null;
  const run = async (): Promise<Job> => {
    const started = await startPagedQuery(depsdevSeededNamesQuery.sql, { ...params, snapshot });
    job = started.job;
    stored ??= {
      key,
      sql: depsdevSeededNamesQuery.sql,
      params,
      depsdevSnapshot: snapshot,
      listed: started.totalRows,
      stats: started.stats,
      names: [],
    };
    return started.job;
  };
  if (!stored) await run();
  const state = stored!;

  async function* pages(): AsyncGenerator<string[]> {
    let read = 0;
    while (read < state.listed) {
      if (read >= state.names.length) {
        const rows = await readQueryPage(
          job ?? (await run()),
          state.names.length,
          NAME_PAGE_SIZE,
          depsdevSeededNamesQuery.rowSchema,
        );
        if (rows.length === 0) return;
        state.names.push(...rows.map((r) => r.name));
        await writeAtomic(path, JSON.stringify(state));
      }
      const page = state.names.slice(read, read + NAME_PAGE_SIZE);
      read += page.length;
      yield page;
    }
  }

  return {
    method: `deps.dev BigQuery: every ${system} package name in its snapshot of ${snapshot.slice(0, 10)}, ordered by FARM_FINGERPRINT(seed:name)`,
    ordered: {
      listed: state.listed,
      pages,
      files: () => {
        const text = state.names.join("\n");
        return [
          {
            url: `${DEPSDEV_DATASET}.PackageVersions, System = ${system}, SnapshotAt = ${snapshot}: first ${state.names.length} of ${state.listed} names in seeded order (${state.stats.bytesProcessed} bytes processed)`,
            sha256: createHash("sha256").update(text, "utf8").digest("hex"),
            bytes: Buffer.byteLength(text, "utf8"),
            fetchedAt: state.stats.ranAt,
          },
        ];
      },
    },
  };
}

/** `systems`: deps.dev system names, from each plug-in's `RegistryPlugin.depsdev`. */
export async function registryAttestations(
  snapshotId: string,
  asOf: Date,
  systems: readonly string[],
): Promise<StoredQuery<RegistryRow>> {
  const snapshot = await depsdevSnapshot(snapshotId, asOf);
  const points = [
    ...quarterBoundaries(asOf).map((q) => ({ label: q.label, until: q.at.toISOString() })),
    { label: "snapshot", until: asOf.toISOString() },
  ];
  const params = { systems: [...systems], points, months: ACTIVITY_MONTHS };
  return storedQuery(queriesDir(snapshotId), "attestations", depsdevRegistryAttestationsQuery, params, snapshot);
}
