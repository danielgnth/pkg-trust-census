/**
 * Step 5 (`verify`): an independent verifier over the flat artifacts on disk. It transitively
 * imports ZERO modules from `src/adapters/` or `src/core/` (enforced by
 * `test/architecture.test.ts`); every rule, decoder, and projector it checks against is restated:
 *
 *  1. `signals.ts`: availability shape, quarter-anchor and latest-release time bounds, rule
 *     re-derivation from traces (`rules.ts`), witness binding (`witness.ts`), claim ladder.
 *  2. `payloads.ts`: every cited response's manifest entry, SHA-256, ownership, AJV schema
 *     (`schemas.ts`), independent wire parse (`wire.ts`), and traced field values (`fields.ts`).
 *  3. `aggregate.ts`: `aggregate.json` and `paper/adoption.csv` re-summed from the signals.
 *  4. Optionally (`--depsdev`), an external oracle passed in by the caller (`depsdev-oracle.ts`).
 *
 * Writes `verification.json`, a machine-checkable certificate of the run.
 */

import { manifestPathIn, snapshotCacheDir } from "../../data-dir.ts";
import type { PackageRecord, SignalPoint, SnapshotAggregate } from "../../types.ts";
import { readGzipJsonl, readJson, readJsonl } from "../shared/files.ts";
import { jsonOutput, writeOutputs } from "../shared/output.ts";
import {
  aggregatePath,
  endpointsSchemaPath,
  OUT,
  outDir,
  packagesJsonlPath,
  signalsJsonlGzPath,
} from "../shared/paths.ts";
import { loadSnapshot } from "../shared/snapshot.ts";
import { checkAdoptionCsv, checkAggregate } from "./aggregate.ts";
import { ErrorLog } from "./errors.ts";
import { loadManifest } from "./manifest.ts";
import { checkPayloads } from "./payloads.ts";
import { compileSchemas } from "./schemas.ts";
import { checkCompleteness, checkSignals, checkTrustDowngrades, type TimeBounds } from "./signals.ts";
import type { ExportedEndpointEntry, ExternalOracle, VerificationReport } from "./types.ts";

export type * from "./types.ts";
export { parseFieldPathSegments } from "./fields.ts";

export async function runVerify(opts: {
  snapshotId: string;
  cacheDirOverride?: string | undefined;
  depsdev?: ExternalOracle | undefined;
  onProgress?: ((msg: string) => void) | undefined;
}): Promise<VerificationReport> {
  const { snapshotId, cacheDirOverride } = opts;
  const log = new ErrorLog();
  const bounds = await timeBounds(snapshotId);

  const schemas = compileSchemas(await readJson<Record<string, ExportedEndpointEntry>>(endpointsSchemaPath(snapshotId)));
  const packages = await readJsonl<PackageRecord>(packagesJsonlPath(snapshotId));
  const signals = await readGzipJsonl<SignalPoint>(signalsJsonlGzPath(snapshotId));
  const agg = await readJson<SnapshotAggregate>(aggregatePath(snapshotId));
  const manifest = await loadManifest(
    manifestPathIn(cacheDirOverride ?? snapshotCacheDir(snapshotId)),
    log,
  );

  const { tracesByCacheKey, fieldTraces, signalsReDerived } = checkSignals(signals, bounds, log);
  checkCompleteness(packages, signals, log);
  checkTrustDowngrades(signals, agg.ecosystems, log);
  const payloads = await checkPayloads({
    tracesByCacheKey,
    manifest,
    cacheDirOverride,
    schemas,
    log,
  });
  opts.onProgress?.(
    `verified ${payloads.uniqueResponsesVerified} cached payloads, ${payloads.schemasValidated} schemas, ${signalsReDerived} rules, ${fieldTraces} field traces`,
  );
  const aggCounts = checkAggregate(agg, packages, signals, new Date(bounds.windowStartMs).toISOString(), log);
  await checkAdoptionCsv(outDir(snapshotId), agg, log);
  const depsdev = opts.depsdev ? await opts.depsdev(packages, signals) : undefined;

  const report: VerificationReport = {
    snapshotId,
    verifiedAt: new Date().toISOString(),
    passed: log.total === 0,
    totalErrors: log.total,
    counts: {
      packages: packages.length,
      signals: signals.length,
      signalsReDerived,
      fieldTraces,
      ...payloads,
      ...aggCounts,
    },
    ...(depsdev ? { depsdev } : {}),
    errors: log.first,
  };
  await writeOutputs(outDir(snapshotId), [jsonOutput(OUT.verification, report)]);
  return report;
}

async function timeBounds(snapshotId: string): Promise<TimeBounds> {
  const cfg = await loadSnapshot(snapshotId);
  const asOfMs = Date.parse(cfg.asOf);
  // 36 calendar months back, the day clamped to the month's end (restated from `core/versions.ts`).
  const windowStart = new Date(asOfMs);
  const day = windowStart.getUTCDate();
  windowStart.setUTCDate(1);
  windowStart.setUTCMonth(windowStart.getUTCMonth() - 36);
  const lastDay = new Date(Date.UTC(windowStart.getUTCFullYear(), windowStart.getUTCMonth() + 1, 0)).getUTCDate();
  windowStart.setUTCDate(Math.min(day, lastDay));
  return {
    asOfMs,
    latestCeilingMs: cfg.finishedAt ? Date.parse(cfg.finishedAt) : asOfMs,
    windowStartMs: windowStart.getTime(),
  };
}
