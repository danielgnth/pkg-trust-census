#!/usr/bin/env bun
/**
 * Stage runner.
 *
 * Every stage is independently re-runnable and keyed by snapshot id, so an interrupted run
 * resumes from the cache and `extract` can be re-run offline as parsers are refined.
 *
 * Interactive prompts appear only on a TTY when a required choice was not supplied on the
 * command line — the pipeline has to stay runnable headless from a scheduled job.
 */

import { defineCommand, runMain } from "citty";
import * as p from "@clack/prompts";
import { ECOSYSTEMS, SAMPLE_LAYERS, type EcosystemId, type SampleLayer } from "./types.ts";
import {
  closeDb,
  dbPath,
  ensureSnapshot,
  finishSnapshot,
  latestSnapshot,
  newSnapshotId,
  openDb,
  snapshotAsOf,
  type Db,
} from "./db/open.ts";
import { packages, sampleMembers, snapshots } from "./db/schema.ts";
import { HttpClient, TOOL_VERSION, USER_AGENT } from "./http/client.ts";
import { ResponseCache } from "./http/cache.ts";
import { implementedEcosystems } from "./adapters/index.ts";
import { RankIncompleteError, runRank, snapshotLayers } from "./stages/rank.ts";
import { runFetch } from "./stages/fetch.ts";
import { runExtract } from "./stages/extract.ts";
import { outDir, runAggregate } from "./stages/aggregate.ts";
import { runLayersReport, runReport } from "./stages/report.ts";
import { runPublish } from "./publish/publish.ts";
import { registryAttestations } from "./bigquery/registry.ts";
import { and, count, desc, eq, isNotNull, sql } from "drizzle-orm";

const isInteractive = () => process.stdout.isTTY === true && !process.env.CI;

const sharedArgs = {
  ecosystem: {
    type: "string" as const,
    description: `comma-separated ecosystems, or "all" (${ECOSYSTEMS.join(", ")})`,
    default: "all",
  },
  snapshot: {
    type: "string" as const,
    description: "snapshot id to operate on (defaults to the most recent)",
  },
};

function parseEcosystems(value: string): EcosystemId[] {
  if (value === "all") return [...ECOSYSTEMS];
  return value.split(",").map((raw) => {
    const e = raw.trim();
    if (!ECOSYSTEMS.includes(e as EcosystemId)) {
      throw new Error(`unknown ecosystem "${e}" (known: ${ECOSYSTEMS.join(", ")})`);
    }
    return e as EcosystemId;
  });
}

/**
 * Narrows the requested list to ecosystems that actually have an adapter, so a default of
 * "all" does something useful while adapters are still landing per milestone.
 */
function withAdapters(requested: EcosystemId[]): { runnable: EcosystemId[]; skipped: EcosystemId[] } {
  const available = new Set(implementedEcosystems());
  return {
    runnable: requested.filter((e) => available.has(e)),
    skipped: requested.filter((e) => !available.has(e)),
  };
}

/** Resolves the snapshot to operate on, prompting only when interactive and ambiguous. */
async function resolveSnapshot(db: Db, explicit: string | undefined): Promise<string> {
  if (explicit) return explicit;

  const rows = db
    .select({ id: snapshots.snapshotId, started: snapshots.startedAt })
    .from(snapshots)
    .orderBy(desc(snapshots.startedAt))
    .limit(10)
    .all();

  if (rows.length === 0) throw new Error("no snapshot found — run `rank` first");
  if (rows.length === 1 || !isInteractive()) return rows[0]!.id;

  const choice = await p.select({
    message: "Which snapshot?",
    options: rows.map((r, i) => ({
      value: r.id,
      label: r.id,
      hint: i === 0 ? "most recent" : r.started.slice(0, 19),
    })),
  });
  if (p.isCancel(choice)) {
    p.cancel("Cancelled.");
    process.exit(1);
  }
  return choice;
}

/**
 * clack's spinner redraws many times a second, which floods a CI log or a piped file.
 * Off a TTY the same calls print the start and stop lines, plus a progress line at most
 * every 15 seconds so a long unattended run still shows where it is.
 */
function spinner(): { start(m: string): void; message(m: string): void; stop(m: string): void } {
  if (isInteractive()) return p.spinner();
  let last = Date.now();
  return {
    start: (m) => p.log.step(m),
    message: (m) => {
      if (Date.now() - last < 15_000) return;
      last = Date.now();
      p.log.message(m);
    },
    stop: (m) => p.log.step(m),
  };
}

function banner(stage: string, snapshotId: string, ecosystems: EcosystemId[], transport: string) {
  p.intro(`pkg-trust-census · ${stage}`);
  p.log.info(
    [
      `snapshot   ${snapshotId}`,
      `ecosystems ${ecosystems.join(", ") || "(none)"}`,
      `transport  ${transport}`,
      `db         ${dbPath()}`,
    ].join("\n"),
  );
}

/** Rate-limit events from the HTTP client: a host blocking, slowing down or recovering. */
const onHttpEvent = (message: string) => p.log.warn(message);

/** The command that finishes a ranking some registries failed. */
function rerunRank(snapshotId: string, layer: SampleLayer, n: number, seed: string | undefined, ecosystems: EcosystemId[]): string {
  return `bun run cli rank --snapshot ${snapshotId} --layer ${layer} --n ${n} --ecosystem ${ecosystems.join(",")}${seed ? ` --seed ${seed}` : ""}`;
}

function parseLayer(value: string): SampleLayer {
  if (!SAMPLE_LAYERS.includes(value as SampleLayer)) throw new Error(`unknown layer "${value}" (known: ${SAMPLE_LAYERS.join(", ")})`);
  return value as SampleLayer;
}

const rank = defineCommand({
  meta: { name: "rank", description: "Build the candidate sample per ecosystem" },
  args: {
    ...sharedArgs,
    n: { type: "string", description: "sample size per ecosystem", default: "50" },
    layer: { type: "string", description: `which sample to build (${SAMPLE_LAYERS.join(", ")})`, default: "top" },
    seed: { type: "string", description: "seed of the random draw (default: the snapshot id)" },
    fresh: { type: "boolean", description: "rank or draw again even where the snapshot already has the sample", default: false },
  },
  async run({ args }) {
    const n = Number(args.n);
    if (!Number.isInteger(n) || n < 1) throw new Error("--n must be a positive integer");
    const layer = parseLayer(args.layer);

    const requested = parseEcosystems(args.ecosystem);
    const { runnable, skipped } = withAdapters(requested);
    const db = openDb();
    // `rank` always begins a new snapshot unless one was named explicitly.
    const snapshotId = args.snapshot ?? newSnapshotId();
    ensureSnapshot(db, snapshotId, { n, ecosystems: runnable }, TOOL_VERSION);

    const http = new HttpClient({ cache: new ResponseCache(snapshotId), onEvent: onHttpEvent });
    await http.cache.load();
    banner("rank", snapshotId, runnable, http.transport.name);
    if (skipped.length) p.log.warn(`no adapter yet: ${skipped.join(", ")}`);

    const s = spinner();
    s.start(layer === "top" ? `ranking top ${n}` : `drawing ${n} active packages`);
    const ranked = (results: Array<{ ecosystem: string; count: number; path: string; reused?: boolean }>) => {
      for (const r of results) p.log.success(`${r.ecosystem}: ${r.count} → ${r.path}${r.reused ? " (kept from an earlier run)" : ""}`);
    };
    try {
      const results = await runRank(runnable, n, snapshotId, db, http, (m) => s.message(m), { layer, seed: args.seed, fresh: args.fresh });
      s.stop(`${layer}: ${results.reduce((a, r) => a + r.count, 0)} packages`);
      ranked(results);
    } catch (err) {
      if (!(err instanceof RankIncompleteError)) {
        s.stop("ranking failed");
        throw err;
      }
      s.stop(`${layer}: ranking incomplete`);
      ranked(err.results);
      for (const f of err.failures) p.log.error(`${f.ecosystem}: ${f.error}`);
      p.log.info(`finish later (kept samples are reused, an interrupted draw continues):\n  ${rerunRank(snapshotId, layer, n, args.seed, err.failures.map((f) => f.ecosystem))}`);
      throw err;
    } finally {
      await http.flush();
      finishSnapshot(db, snapshotId);
      closeDb(db);
    }
    p.outro(`snapshot ${snapshotId} — next: bun run cli fetch --snapshot ${snapshotId}`);
  },
});

const fetch = defineCommand({
  meta: { name: "fetch", description: "Warm the response cache for the sampled packages" },
  args: sharedArgs,
  async run({ args }) {
    const requested = parseEcosystems(args.ecosystem);
    const { runnable } = withAdapters(requested);
    const db = openDb();
    const snapshotId = await resolveSnapshot(db, args.snapshot);

    const http = new HttpClient({ cache: new ResponseCache(snapshotId), onEvent: onHttpEvent });
    await http.cache.load();
    banner("fetch", snapshotId, runnable, http.transport.name);

    const s = spinner();
    s.start("fetching");
    try {
      const summaries = await runFetch(runnable, snapshotId, db, http, (prog) => {
        s.message(`[${prog.ecosystem}] ${prog.index}/${prog.total} ${prog.package}`);
        if (prog.error) p.log.error(`${prog.package}: ${prog.error}`);
      });
      s.stop("fetch complete");

      for (const sum of summaries) {
        const line = `${sum.ecosystem}: ${sum.succeeded}/${sum.attempted}`;
        if (sum.failed) p.log.warn(`${line} (${sum.failed} failed — recorded as fetch_error)`);
        else p.log.success(line);
      }
      if (summaries.length === 0) p.log.warn("nothing to fetch — run `rank` first");
    } catch (err) {
      s.stop("fetch failed");
      throw err;
    } finally {
      await http.flush();
      finishSnapshot(db, snapshotId);
      closeDb(db);
    }

    p.outro(
      `fetched=${http.stats.fetched} cached=${http.stats.cacheHits} ` +
        `retries=${http.stats.retries} errors=${http.stats.errors}`,
    );
  },
});

const extract = defineCommand({
  meta: { name: "extract", description: "Parse cached responses into versions and signals (offline)" },
  args: {
    ...sharedArgs,
    cache: { type: "string", description: "read a published cache release unpacked in this folder, not the snapshot's own cache" },
  },
  async run({ args }) {
    const { runnable } = withAdapters(parseEcosystems(args.ecosystem));
    const db = openDb();
    const snapshotId = await resolveSnapshot(db, args.snapshot);
    const http = new HttpClient({ cache: args.cache ? ResponseCache.at(args.cache) : new ResponseCache(snapshotId) });
    await http.cache.load();
    banner("extract", snapshotId, runnable, "cache only");

    const s = spinner();
    s.start("extracting");
    try {
      const summaries = await runExtract(runnable, snapshotId, db, http.cache, (prog) => {
        s.message(`[${prog.ecosystem}] ${prog.index}/${prog.total} ${prog.package}`);
        if (prog.error) p.log.error(`${prog.package}: ${prog.error}`);
      });
      s.stop("extract complete");
      for (const sum of summaries) {
        const line = `${sum.ecosystem}: ${sum.extracted}/${sum.packages} packages, ${sum.versions} versions, ${sum.signals} signals, ${sum.advisoryMatches} advisory matches${sum.osvNotAsked ? ` (${sum.osvNotAsked} not asked of OSV for this version set: re-fetch to ask)` : ""}`;
        if (sum.failed) p.log.warn(`${line} (${sum.failed} failed — recorded as extract_error)`);
        else p.log.success(line);
      }
      if (summaries.length === 0) p.log.warn("nothing to extract — run `rank` and `fetch` first");
    } catch (err) {
      s.stop("extract failed");
      throw err;
    } finally {
      closeDb(db);
    }
    p.outro(`next: bun run cli aggregate --snapshot ${snapshotId}`);
  },
});

const aggregate = defineCommand({
  meta: { name: "aggregate", description: "Compute the adoption matrix and series, per sample layer" },
  args: { snapshot: sharedArgs.snapshot },
  async run({ args }) {
    const db = openDb();
    try {
      const snapshotId = await resolveSnapshot(db, args.snapshot);
      p.intro(`pkg-trust-census · aggregate · ${snapshotId}`);
      for (const layer of snapshotLayers(db, snapshotId)) {
        const { aggregate: agg, path } = await runAggregate(db, snapshotId, layer);
        p.log.success(`${layer}: ${agg.matrix.length} matrix cells, ${agg.series.length} series points → ${path}`);
      }
      p.outro(`next: bun run cli report --snapshot ${snapshotId}`);
    } finally {
      closeDb(db);
    }
  },
});

const report = defineCommand({
  meta: { name: "report", description: "Write summary, matrix, CSVs and charts" },
  args: { snapshot: sharedArgs.snapshot },
  async run({ args }) {
    const db = openDb();
    try {
      const snapshotId = await resolveSnapshot(db, args.snapshot);
      p.intro(`pkg-trust-census · report · ${snapshotId}`);
      for (const layer of snapshotLayers(db, snapshotId)) {
        const { dir, files } = await runReport(db, snapshotId, layer);
        p.log.success(`${layer}: ${files.length} files → ${dir}`);
      }
      const compared = await runLayersReport(db, snapshotId);
      if (compared) p.log.success(`top vs random: ${compared.files.length} files → ${compared.dir}`);
      p.outro(`open ${outDir(snapshotId)}/README.md`);
    } finally {
      closeDb(db);
    }
  },
});

const publish = defineCommand({
  meta: { name: "publish", description: "Redact a snapshot's response cache and pack it as a GitHub release" },
  args: {
    snapshot: sharedArgs.snapshot,
    upload: { type: "boolean", description: "create or update the release with gh (otherwise only stage it)", default: false },
  },
  async run({ args }) {
    const db = openDb();
    try {
      const snapshotId = await resolveSnapshot(db, args.snapshot);
      p.intro(`pkg-trust-census · publish · ${snapshotId}`);
      const s = spinner();
      s.start("redacting");
      const r = await runPublish(db, snapshotId, { upload: args.upload, onProgress: (m) => s.message(m) });
      s.stop(`${r.entries} responses, ${r.redacted} redacted; same ${r.compared.signals} signals from the redacted cache`);
      if (r.missing.length) p.log.warn(`${r.missing.length} manifest records without a payload were left out`);
      for (const a of r.assets) p.log.success(`${a.name}  ${(a.bytes / 1e6).toFixed(1)} MB`);
      p.outro(r.uploaded ? `release ${r.tag} updated` : `staged in ${r.dir} — run with --upload to publish release ${r.tag}`);
    } finally {
      closeDb(db);
    }
  },
});

const registry = defineCommand({
  meta: { name: "registry", description: "Count attestations across whole registries from deps.dev's BigQuery dataset (needs a Google login)" },
  args: { snapshot: sharedArgs.snapshot },
  async run({ args }) {
    const db = openDb();
    try {
      const snapshotId = await resolveSnapshot(db, args.snapshot);
      p.intro(`pkg-trust-census · registry · ${snapshotId}`);
      const s = spinner();
      s.start("querying deps.dev (a stored result is reused)");
      const q = await registryAttestations(snapshotId, snapshotAsOf(db, snapshotId));
      s.stop(`${q.rows.length} rows from deps.dev snapshot ${q.depsdevSnapshot}; ${(q.stats.bytesProcessed / 1024 ** 3).toFixed(1)} GiB processed`);
      p.outro(`next: bun run cli report --snapshot ${snapshotId}`);
    } finally {
      closeDb(db);
    }
  },
});

/** All five stages in order: the unattended path for a scheduled run. */
const run = defineCommand({
  meta: { name: "run", description: "rank → fetch → extract → aggregate → report, in one go" },
  args: {
    ...sharedArgs,
    n: { type: "string", description: "top sample size per ecosystem", default: "50" },
    random: { type: "string", description: "random sample size per ecosystem (0: none)", default: "0" },
    seed: { type: "string", description: "seed of the random draw (default: the snapshot id)" },
  },
  async run({ args }) {
    const n = Number(args.n);
    if (!Number.isInteger(n) || n < 1) throw new Error("--n must be a positive integer");
    const random = Number(args.random);
    if (!Number.isInteger(random) || random < 0) throw new Error("--random must be a non-negative integer");
    const snapshotId = args.snapshot ?? newSnapshotId();
    const shared = { ecosystem: args.ecosystem, snapshot: snapshotId };
    // A registry whose ranking failed does not hold up the others: they are fetched and extracted,
    // and the run stops before the report, which would otherwise describe an incomplete sample.
    const unfinished: string[] = [];
    const rankLayer = async (layer: SampleLayer, size: number, seed?: string) => {
      try {
        await rank.run!({ args: { ...shared, n: String(size), layer, seed, fresh: false }, rawArgs: [], cmd: rank } as never);
      } catch (err) {
        if (!(err instanceof RankIncompleteError)) throw err;
        unfinished.push(rerunRank(snapshotId, layer, size, seed, err.failures.map((f) => f.ecosystem)));
      }
    };
    await rankLayer("top", n);
    if (random > 0) await rankLayer("random", random, args.seed);
    await fetch.run!({ args: shared, rawArgs: [], cmd: fetch } as never);
    await extract.run!({ args: shared, rawArgs: [], cmd: extract } as never);
    if (unfinished.length) {
      const then = ["fetch", "extract", "aggregate", "report"].map((stage) => `bun run cli ${stage} --snapshot ${snapshotId}`);
      throw new Error(`ranking incomplete, so no aggregate or report yet. Once the registry allows it:\n  ${[...unfinished, ...then].join("\n  ")}`);
    }
    await aggregate.run!({ args: { snapshot: snapshotId }, rawArgs: [], cmd: aggregate } as never);
    await report.run!({ args: { snapshot: snapshotId }, rawArgs: [], cmd: report } as never);
  },
});

const status = defineCommand({
  meta: { name: "status", description: "Show snapshots, cache and coverage" },
  async run() {
    const db = openDb();
    const http = new HttpClient({ cache: new ResponseCache(latestSnapshot(db) ?? undefined) });
    await http.cache.load();

    const snaps = db
      .select({
        id: snapshots.snapshotId,
        started: snapshots.startedAt,
        finished: snapshots.finishedAt,
      })
      .from(snapshots)
      .orderBy(desc(snapshots.startedAt))
      .all();

    p.intro("pkg-trust-census · status");
    p.log.info(`db ${dbPath()}\ncached responses (latest snapshot) ${http.cache.size}\ntransport ${http.transport.name}`);

    if (snaps.length === 0) {
      p.log.warn("no snapshots yet — run `rank`");
    } else {
      const latest = latestSnapshot(db);
      for (const s of snaps) {
        p.log.message(
          `${s.id}${s.id === latest ? " (latest)" : ""}  ` +
            `started ${s.started.slice(0, 19)}  ${s.finished ? "complete" : "INCOMPLETE"}`,
        );
      }

      const coverage = db
        .select({
          layer: sampleMembers.layer,
          ecosystem: packages.ecosystem,
          total: count(),
          fetched: sql<number>`SUM(CASE WHEN ${packages.fetchTimestamp} IS NOT NULL THEN 1 ELSE 0 END)`,
          errors: sql<number>`SUM(CASE WHEN ${packages.fetchError} IS NOT NULL THEN 1 ELSE 0 END)`,
          extractErrors: sql<number>`SUM(CASE WHEN ${packages.extractError} IS NOT NULL THEN 1 ELSE 0 END)`,
        })
        .from(packages)
        .innerJoin(
          sampleMembers,
          and(eq(sampleMembers.snapshotId, packages.snapshotId), eq(sampleMembers.ecosystem, packages.ecosystem), eq(sampleMembers.packageName, packages.packageName)),
        )
        .where(eq(packages.snapshotId, latest!))
        .groupBy(sampleMembers.layer, packages.ecosystem)
        .all();

      for (const c of coverage) {
        p.log.message(
          `  ${c.layer} ${c.ecosystem}: ${c.total} sampled, ${c.fetched} fetched` +
            (c.errors ? `, ${c.errors} fetch errors` : "") +
            (c.extractErrors ? `, ${c.extractErrors} extract errors` : ""),
        );
      }
    }

    // Packages of the latest snapshot's samples only: a name dropped by a redraw keeps its row.
    const failures = db
      .selectDistinct({ ecosystem: packages.ecosystem, name: packages.packageName, err: packages.fetchError })
      .from(packages)
      .innerJoin(
        sampleMembers,
        and(eq(sampleMembers.snapshotId, packages.snapshotId), eq(sampleMembers.ecosystem, packages.ecosystem), eq(sampleMembers.packageName, packages.packageName)),
      )
      .where(and(eq(packages.snapshotId, latestSnapshot(db) ?? ""), isNotNull(packages.fetchError)))
      .limit(5)
      .all();
    for (const f of failures) p.log.error(`${f.ecosystem}/${f.name}: ${f.err}`);

    closeDb(db);
    p.outro("ok");
  },
});

const main = defineCommand({
  meta: {
    name: "pkg-trust-census",
    version: TOOL_VERSION,
    description: "Census of trust-signal adoption across seven package registries",
  },
  subCommands: {
    rank,
    fetch,
    extract,
    aggregate,
    report,
    run,
    publish,
    registry,
    status,
  },
  setup() {
    if (process.env.PKG_TRUST_QUIET !== "1") {
      // Printed once per invocation: registries are entitled to know who is calling.
      process.stderr.write(`UA: ${USER_AGENT}\n`);
    }
  },
});

runMain(main);
