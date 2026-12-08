/**
 * Step 2 (`fetch`): warms `data/cache/<id>/` for every sampled package by running each plug-in's
 * `collect` through `LiveCachingPort`. A package that fails is recorded in `fetch-errors.json`
 * (and cleared again once a later run fetches it) instead of stopping the step.
 */

import { rm } from "node:fs/promises";
import { getPlugin } from "../../adapters/index.ts";
import { LiveCachingPort, type HttpClient } from "../../http/client.ts";
import type { EcosystemId } from "../../types.ts";
import { forEachSampledPackage, type PackageProgress } from "../shared/iterate.ts";
import { packageKey } from "../shared/util.ts";
import { jsonOutput, writeOutputs } from "../shared/output.ts";
import { fetchErrorsPath, OUT, outDir } from "../shared/paths.ts";
import { loadSampledPackages } from "../shared/sample.ts";
import { loadSnapshot } from "../shared/snapshot.ts";
import { loadFetchErrors } from "../shared/fetch-errors.ts";

export interface FetchSummary {
  ecosystem: EcosystemId;
  attempted: number;
  succeeded: number;
  failed: number;
}

export async function runFetch(opts: {
  ecosystems: readonly EcosystemId[];
  snapshotId: string;
  http: HttpClient;
  onProgress?: ((p: PackageProgress) => void) | undefined;
}): Promise<FetchSummary[]> {
  const asOf = new Date((await loadSnapshot(opts.snapshotId)).asOf);
  const port = new LiveCachingPort(opts.http);
  const errors = await loadFetchErrors(opts.snapshotId);
  const key = (eco: EcosystemId, name: string) => packageKey({ ecosystem: eco, package: name });

  const sample = await loadSampledPackages(opts.snapshotId, opts.ecosystems);
  // Errors of packages no longer sampled (a `--fresh` re-rank dropped them) would still mark
  // them failed; only this run's ecosystems are pruned, the others are kept as they were.
  const sampled = new Set(
    [...sample.byEcosystem].flatMap(([eco, pkgs]) => pkgs.map((p) => key(eco, p.candidate.name))),
  );
  for (const k of Object.keys(errors)) {
    if (opts.ecosystems.some((e) => k.startsWith(`${e}/`)) && !sampled.has(k)) delete errors[k];
  }

  const summaries = await forEachSampledPackage<FetchSummary>({
    sample,
    ecosystems: opts.ecosystems,
    start: (ecosystem, total) => ({ ecosystem, attempted: total, succeeded: 0, failed: 0 }),
    async visit(item, summary, eco) {
      await getPlugin(eco).collect(item.candidate, port, { asOf });
      delete errors[key(eco, item.candidate.name)];
      summary.succeeded++;
    },
    onError(item, summary, message, eco) {
      errors[key(eco, item.candidate.name)] = message;
      summary.failed++;
    },
    finish: () => opts.http.flush(),
    onProgress: opts.onProgress,
  });

  if (Object.keys(errors).length > 0) {
    await writeOutputs(outDir(opts.snapshotId), [jsonOutput(OUT.fetchErrors, errors)]);
  } else {
    // Every earlier failure was fetched this time: a stale file would still mark them failed.
    await rm(fetchErrorsPath(opts.snapshotId), { force: true });
  }
  return summaries;
}
