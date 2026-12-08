/**
 * Step 3 (`extract`): 100% offline. Replays every sampled package's cached responses through
 * `OfflineReplayPort` and the plug-in's `collect` + `extract`, then writes:
 *  - `endpoints.schema.json`: every HTTP and BigQuery schema used in the study
 *  - `packages.jsonl` + `packages.csv`: per-package sample membership and status
 *  - `signals.jsonl.gz`: every traced `SignalPoint`
 *  - `signals_latest.csv`: latest-release and package-level signals for inspection
 */

import { getPlugin } from "../../adapters/index.ts";
import { exportEndpointSchemas } from "../../core/endpoint.ts";
import type { ResponseCache } from "../../http/cache.ts";
import { OfflineReplayPort } from "../../http/replay.ts";
import type { EcosystemId, PackageRecord, SignalPoint } from "../../types.ts";
import { loadFetchErrors } from "../shared/fetch-errors.ts";
import { forEachSampledPackage, type PackageProgress } from "../shared/iterate.ts";
import { packageKey } from "../shared/util.ts";
import { gzipJsonlOutput, jsonlOutput, jsonOutput, writeOutputs } from "../shared/output.ts";
import { OUT, outDir } from "../shared/paths.ts";
import { loadSampledPackages } from "../shared/sample.ts";
import { loadSnapshot } from "../shared/snapshot.ts";
import { packagesCsv } from "./outputs/packages-csv.ts";
import { isLatestOrPackage, signalsLatestCsv } from "./outputs/signals-latest-csv.ts";
import { comparePackages, compareSignals, packageRecord, previousRows } from "./records.ts";

export interface ExtractSummary {
  ecosystem: EcosystemId;
  packages: number;
  extracted: number;
  notPackages: number;
  failed: number;
  versions: number;
  signals: number;
}

export async function runExtract(opts: {
  ecosystems: readonly EcosystemId[];
  snapshotId: string;
  cache: ResponseCache;
  onProgress?: ((p: PackageProgress) => void) | undefined;
}): Promise<ExtractSummary[]> {
  const ctx = { asOf: new Date((await loadSnapshot(opts.snapshotId)).asOf) };
  await opts.cache.load();
  const port = new OfflineReplayPort(opts.cache);
  const fetchErrors = await loadFetchErrors(opts.snapshotId);
  const fetchError = (eco: EcosystemId, name: string) =>
    fetchErrors[packageKey({ ecosystem: eco, package: name })] ?? null;

  const packages: PackageRecord[] = [];
  const signals: SignalPoint[] = [];
  const summaries = await forEachSampledPackage<ExtractSummary>({
    sample: await loadSampledPackages(opts.snapshotId, opts.ecosystems),
    ecosystems: opts.ecosystems,
    start: (ecosystem, total) => ({
      ecosystem,
      packages: total,
      extracted: 0,
      notPackages: 0,
      failed: 0,
      versions: 0,
      signals: 0,
    }),
    async visit(item, sum, eco) {
      const plugin = getPlugin(eco);
      const extracted = plugin.extract(item.candidate, await plugin.collect(item.candidate, port, ctx), ctx);
      if (extracted.notPackage) sum.notPackages++;
      else sum.extracted++;
      sum.versions += extracted.keptVersions.length;
      sum.signals += extracted.signals.length;
      packages.push(packageRecord(item, extracted, { fetchError: fetchError(eco, item.candidate.name), extractError: null }));
      signals.push(...extracted.signals);
    },
    onError(item, sum, message, eco) {
      sum.failed++;
      packages.push(packageRecord(item, null, { fetchError: fetchError(eco, item.candidate.name), extractError: message }));
    },
    onProgress: opts.onProgress,
  });

  // Extracting some ecosystems keeps the others' rows from the previous extract of this snapshot.
  const others = await previousRows(opts.snapshotId, new Set(opts.ecosystems));
  packages.push(...others.packages);
  signals.push(...others.signals);
  packages.sort(comparePackages);
  signals.sort(compareSignals);
  await writeOutputs(outDir(opts.snapshotId), [
    jsonOutput(OUT.endpointsSchema, exportEndpointSchemas()),
    jsonlOutput(OUT.packagesJsonl, packages),
    gzipJsonlOutput(OUT.signalsJsonlGz, signals),
    packagesCsv.output(packages),
    signalsLatestCsv.output(signals.filter(isLatestOrPackage)),
  ]);
  return summaries;
}
