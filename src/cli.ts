#!/usr/bin/env bun
/**
 * Deterministic, non-interactive CLI runner for the 7-registry trust-signal pipeline.
 *
 *   bun run cli rank      [--snapshot <id>] [--layer top|random] [--n <size>] [--seed <s>] [--ecosystem all]
 *   bun run cli fetch     [--snapshot <id>] [--ecosystem all]
 *   bun run cli extract   [--snapshot <id>] [--ecosystem all] [--cache <dir>]
 *   bun run cli aggregate [--snapshot <id>]
 *   bun run cli verify    [--snapshot <id>] [--depsdev]
 *   bun run cli registry  [--snapshot <id>]
 *   bun run cli run       [--snapshot <id>] [--n <size>] [--random <size>] [--seed <s>] [--ecosystem all]
 *   bun run cli status
 *
 * Without `--n` / `--random`, an existing snapshot keeps the sample sizes in its config
 * (`topN`, `randomN`), so re-running a stage never silently re-ranks it at another size; a new
 * snapshot defaults to a top-50 sample and no random layer.
 *
 * Markdown reports and charts are rendered by `src-unverified/` (outside verification scope):
 *   bun run report        [--snapshot <id>]
 *   bun run viz           [--snapshot <id>]
 */

import { parseArgs } from "node:util";
import { ResponseCache } from "./http/cache.ts";
import { allPlugins } from "./adapters/index.ts";
import type { HttpClient } from "./http/client.ts";
import { runAggregate } from "./pipeline/aggregate/index.ts";
import { runExtract } from "./pipeline/extract/index.ts";
import { outDir } from "./pipeline/shared/paths.ts";
import { loadSampledPackages } from "./pipeline/shared/sample.ts";
import {
  assertSnapshotId,
  finishSnapshot,
  listSnapshots,
  loadSnapshot,
  newSnapshotId,
  resolveSampleSize,
  resolveSnapshotId,
} from "./pipeline/shared/snapshot.ts";
import { runVerify } from "./pipeline/verify/index.ts";
import {
  ECOSYSTEMS,
  SAMPLE_LAYERS,
  type EcosystemId,
  type SampleLayer,
} from "./types.ts";

function parseEcosystemList(raw: string | undefined): EcosystemId[] {
  if (!raw || raw === "all") return [...ECOSYSTEMS];
  return raw.split(",").map((part) => {
    const e = part.trim() as EcosystemId;
    if (!ECOSYSTEMS.includes(e)) {
      throw new Error(`unknown ecosystem "${e}" (expected: ${ECOSYSTEMS.join(", ")})`);
    }
    return e;
  });
}

function parseLayer(raw: string | undefined): SampleLayer {
  const layer = (raw ?? "top") as SampleLayer;
  if (!SAMPLE_LAYERS.includes(layer)) {
    throw new Error(`unknown layer "${layer}" (expected: ${SAMPLE_LAYERS.join(", ")})`);
  }
  return layer;
}

/**
 * Live client paced by the host policies every plug-in and provider declares, caching into
 * `data/cache/<cacheId>/` (a snapshot's cache, or the dated deps.dev oracle cache).
 */
async function liveClient(cacheId: string): Promise<HttpClient> {
  // Loaded here, not at the top: offline commands (extract, aggregate, verify) never load ky,
  // p-queue, or the live pipeline steps.
  const [{ HttpClient, USER_AGENT }, { hostPolicies }] = await Promise.all([
    import("./http/client.ts"),
    import("./pipeline/shared/hosts.ts"),
  ]);
  if (process.env.PKG_TRUST_QUIET !== "1") process.stderr.write(`UA: ${USER_AGENT}\n`);
  const http = new HttpClient({
    cache: new ResponseCache(cacheId),
    policies: hostPolicies(),
    onEvent: (m) => console.warn(`  [rate-limit] ${m}`),
  });
  await http.cache.load();
  return http;
}

/**
 * Cache folder for the live `verify --depsdev` oracle, one per UTC day. Kept out of the
 * snapshot's own cache so the frozen census responses (and the `requests.json` manifest summary)
 * never change, and dated so a later run asks deps.dev again instead of replaying old answers.
 */
function depsdevCacheId(now: Date = new Date()): string {
  return `depsdev-oracle-${now.toISOString().slice(0, 10).replace(/-/g, "")}`;
}

function logStep(msg: string): void {
  console.log(`[pkg-trust-census] ${msg}`);
}

function throttledProgress(): (msg: string) => void {
  let last = 0;
  return (msg: string) => {
    const now = Date.now();
    if (now - last >= 5_000) {
      last = now;
      console.log(`  ${msg}`);
    }
  };
}

async function main(): Promise<void> {
  const [sub, ...rest] = process.argv.slice(2);
  if (!sub || sub === "--help" || sub === "-h") {
    printHelp();
    return;
  }
  const { values } = parseArgs({
    args: rest,
    options: {
      snapshot: { type: "string" },
      ecosystem: { type: "string", default: "all" },
      layer: { type: "string", default: "top" },
      n: { type: "string" },
      random: { type: "string" },
      seed: { type: "string" },
      fresh: { type: "boolean", default: false },
      cache: { type: "string" },
      depsdev: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    printHelp();
    return;
  }

  const ecosystems = parseEcosystemList(values.ecosystem);
  const progress = throttledProgress();

  switch (sub) {
    case "rank": {
      const { RankIncompleteError, runRank } = await import("./pipeline/rank/index.ts");
      const layer = parseLayer(values.layer);
      const snapshotId = assertSnapshotId(values.snapshot ?? newSnapshotId());
      const n = await resolveSampleSize(values.n, snapshotId, layer, "--n");
      if (n < 1) throw new Error(`--n is required: snapshot ${snapshotId} has no ${layer} sample size`);
      const http = await liveClient(snapshotId);
      logStep(`rank · snapshot=${snapshotId} layer=${layer} n=${n}`);
      let rankedAnew = false;
      try {
        const res = await runRank({
          ecosystems,
          n,
          snapshotId,
          layer,
          seed: values.seed,
          fresh: values.fresh,
          http,
          onProgress: progress,
        });
        rankedAnew = res.some((r) => !r.reused);
        for (const r of res) {
          logStep(`${r.ecosystem} (${r.layer}): ${r.count} -> ${r.path}${r.reused ? " (reused)" : ""}`);
        }
      } catch (err) {
        if (err instanceof RankIncompleteError) rankedAnew = err.results.some((r) => !r.reused);
        throw err;
      } finally {
        await http.flush();
        if (rankedAnew || http.stats.fetched > 0) await finishSnapshot(snapshotId);
      }
      break;
    }

    case "fetch": {
      const { runFetch } = await import("./pipeline/fetch/index.ts");
      const snapshotId = await resolveSnapshotId(values.snapshot);
      const http = await liveClient(snapshotId);
      logStep(`fetch · snapshot=${snapshotId}`);
      try {
        const res = await runFetch({
          ecosystems,
          snapshotId,
          http,
          onProgress: (p) => {
            progress(`[${p.ecosystem}] ${p.index}/${p.total} ${p.package}`);
            if (p.error) console.error(`  [fetch-error] ${p.ecosystem}/${p.package}: ${p.error}`);
          },
        });
        for (const s of res) {
          logStep(`${s.ecosystem}: ${s.succeeded}/${s.attempted} fetched (${s.failed} failed)`);
        }
        logStep(`${http.stats.fetched} network requests, ${http.stats.cacheHits} cache hits`);
      } finally {
        await http.flush();
        // A fetch served entirely from the cache collected nothing, so `finishedAt` stays put.
        if (http.stats.fetched > 0) await finishSnapshot(snapshotId);
      }
      break;
    }

    case "extract": {
      const snapshotId = await resolveSnapshotId(values.snapshot);
      const cache = values.cache ? ResponseCache.at(values.cache) : new ResponseCache(snapshotId);
      logStep(`extract (offline) · snapshot=${snapshotId}`);
      const res = await runExtract({
        ecosystems,
        snapshotId,
        cache,
        onProgress: (p) => {
          progress(`[${p.ecosystem}] ${p.index}/${p.total} ${p.package}`);
          if (p.error) console.error(`  [extract-error] ${p.ecosystem}/${p.package}: ${p.error}`);
        },
      });
      for (const s of res) {
        logStep(
          `${s.ecosystem}: ${s.extracted}/${s.packages} extracted (${s.notPackages} notPackage, ${s.failed} failed) · ${s.versions} versions · ${s.signals} signals`,
        );
      }
      break;
    }

    case "aggregate": {
      const snapshotId = await resolveSnapshotId(values.snapshot);
      logStep(`aggregate · snapshot=${snapshotId}`);
      const agg = await runAggregate(snapshotId);
      for (const [layer, la] of Object.entries(agg.layers)) {
        logStep(`${layer}: ${la.matrix.length} matrix cells, ${la.series.length} series points -> ${outDir(snapshotId)}`);
      }
      break;
    }

    case "report":
      throw new Error("reports are rendered outside src/ now: run `bun run report [--snapshot <id>]`");

    case "verify": {
      const snapshotId = await resolveSnapshotId(values.snapshot);
      logStep(`verify · snapshot=${snapshotId}${values.depsdev ? " (+deps.dev)" : ""}`);
      const rep = await runVerify({
        snapshotId,
        cacheDirOverride: values.cache,
        depsdev: values.depsdev
          ? (await import("./pipeline/verify/depsdev-oracle.ts")).depsdevOracle(await liveClient(depsdevCacheId()), logStep)
          : undefined,
        onProgress: logStep,
      });
      logStep(
        `result=${rep.passed ? "PASSED" : "FAILED"} · responses=${rep.counts.uniqueResponsesVerified} schemas=${rep.counts.schemasValidated} traces=${rep.counts.fieldTraces}`,
      );
      if (!rep.passed) {
        for (const err of rep.errors) console.error(`  [verify-error] ${err}`);
        process.exit(1);
      }
      break;
    }

    case "registry": {
      const snapshotId = await resolveSnapshotId(values.snapshot);
      const cfg = await loadSnapshot(snapshotId);
      logStep(`registry (deps.dev BigQuery) · snapshot=${snapshotId}`);
      const systems = allPlugins().flatMap((p) => (p.depsdev ? [p.depsdev.system] : []));
      const { registryAttestations } = await import("./providers/depsdev-bigquery.ts");
      const q = await registryAttestations(snapshotId, new Date(cfg.asOf), systems);
      logStep(
        `${q.rows.length} rows from deps.dev snapshot ${q.depsdevSnapshot} (${(q.stats.bytesProcessed / 1024 ** 3).toFixed(1)} GiB processed)`,
      );
      break;
    }

    case "run": {
      const [{ RankIncompleteError, runRank }, { runFetch }] = await Promise.all([
        import("./pipeline/rank/index.ts"),
        import("./pipeline/fetch/index.ts"),
      ]);
      const snapshotId = assertSnapshotId(values.snapshot ?? newSnapshotId());
      const n = await resolveSampleSize(values.n, snapshotId, "top", "--n");
      const random = await resolveSampleSize(values.random, snapshotId, "random", "--random");
      const http = await liveClient(snapshotId);
      let rankedAnew = false;
      const incomplete: string[] = [];
      try {
        try {
          const res = await runRank({ ecosystems, n, snapshotId, layer: "top", fresh: values.fresh, http, onProgress: progress });
          rankedAnew ||= res.some((r) => !r.reused);
        } catch (err) {
          if (!(err instanceof RankIncompleteError)) throw err;
          rankedAnew ||= err.results.some((r) => !r.reused);
          incomplete.push(...err.failures.map((f) => `top:${f.ecosystem}`));
        }
        if (random > 0) {
          try {
            const res = await runRank({
              ecosystems,
              n: random,
              snapshotId,
              layer: "random",
              seed: values.seed,
              fresh: values.fresh,
              http,
              onProgress: progress,
            });
            rankedAnew ||= res.some((r) => !r.reused);
          } catch (err) {
            if (!(err instanceof RankIncompleteError)) throw err;
            rankedAnew ||= err.results.some((r) => !r.reused);
            incomplete.push(...err.failures.map((f) => `random:${f.ecosystem}`));
          }
        }
        await runFetch({ ecosystems, snapshotId, http, onProgress: (p) => progress(`[${p.ecosystem}] ${p.index}/${p.total}`) });
      } finally {
        await http.flush();
        if (rankedAnew || http.stats.fetched > 0) await finishSnapshot(snapshotId);
      }
      await runExtract({ ecosystems, snapshotId, cache: http.cache });
      if (incomplete.length > 0) {
        throw new Error(`ranking incomplete (${incomplete.join(", ")}); re-run to finish`);
      }
      await runAggregate(snapshotId);
      const rep = await runVerify({ snapshotId, onProgress: logStep });
      if (!rep.passed) throw new Error(`verification failed with ${rep.totalErrors} errors`);
      logStep(`verified · render with \`bun run report --snapshot ${snapshotId}\` and \`bun run viz --snapshot ${snapshotId}\``);
      break;
    }

    case "status": {
      const snaps = await listSnapshots();
      if (snaps.length === 0) {
        logStep("no snapshots in data/snapshots/");
        return;
      }
      for (const s of snaps) {
        const cache = new ResponseCache(s.snapshotId);
        await cache.load();
        const { layersPresent, byEcosystem } = await loadSampledPackages(s.snapshotId);
        const totalSampled = [...byEcosystem.values()].reduce((acc, l) => acc + l.length, 0);
        logStep(
          `${s.snapshotId}  asOf=${s.asOf}  layers=[${layersPresent.join(",")}]  uniquePackages=${totalSampled}  cachedResponses=${cache.size}`,
        );
      }
      break;
    }

    default:
      throw new Error(`unknown command "${sub}" (run with --help)`);
  }
}

function printHelp(): void {
  console.log(
    [
      "pkg-trust-census — Verifiable trust-signal census across seven package registries",
      "",
      "Commands:",
      "  rank       Build candidate samples (--layer top|random --n <size>; default: the snapshot's size)",
      "  fetch      Warm HTTP response cache for sampled packages",
      "  extract    Offline extraction to endpoints.schema.json + signals.jsonl.gz",
      "  aggregate  Compute aggregate.json + LaTeX paper/*.csv tables",
      "  verify     Independent AJV schema + SHA-256 + field-trace verification (--depsdev)",
      "  registry   Query whole-registry Sigstore counts from deps.dev BigQuery",
      "  run        End-to-end: rank -> fetch -> extract -> aggregate -> verify",
      "  status     Show snapshots, sample counts, and cache sizes",
      "",
      "Outside verification scope (read only finished files under data/, never src/ code):",
      "  bun run report  Render paper.md + summary.md + layers.csv + requests.json (+ registry.md)",
      "                  from data/out/<id>/, data/cache/<id>/manifest.jsonl, data/bigquery/<id>/",
      "  bun run viz     Render exploratory charts/*.svg from data/out/<id>/aggregate.json",
    ].join("\n"),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
