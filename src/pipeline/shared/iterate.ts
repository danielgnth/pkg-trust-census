/**
 * The walk `fetch` and `extract` share: every sampled package of every requested ecosystem, in
 * order, with one summary per ecosystem. A package that throws is reported to `onError` and the
 * walk moves on, so one bad package never stops a step.
 */

import type { EcosystemId } from "../../types.ts";
import { errorMessage } from "./util.ts";
import type { Sample, SampledPackage } from "./sample.ts";

export interface PackageProgress {
  ecosystem: EcosystemId;
  index: number;
  total: number;
  package: string;
  error?: string;
}

export async function forEachSampledPackage<Summary>(opts: {
  sample: Sample;
  ecosystems: readonly EcosystemId[];
  /** A fresh summary for an ecosystem with `total` sampled packages. */
  start: (ecosystem: EcosystemId, total: number) => Summary;
  visit: (item: SampledPackage, summary: Summary, ecosystem: EcosystemId) => Promise<void>;
  onError: (item: SampledPackage, summary: Summary, message: string, ecosystem: EcosystemId) => void;
  /** Runs after an ecosystem's last package (e.g. flushing the response cache). */
  finish?: (ecosystem: EcosystemId, summary: Summary) => Promise<void>;
  onProgress?: ((p: PackageProgress) => void) | undefined;
}): Promise<Summary[]> {
  const summaries: Summary[] = [];
  for (const ecosystem of opts.ecosystems) {
    const items = opts.sample.byEcosystem.get(ecosystem);
    if (!items?.length) continue;
    const summary = opts.start(ecosystem, items.length);
    for (const [i, item] of items.entries()) {
      const progress = { ecosystem, index: i + 1, total: items.length, package: item.candidate.name };
      try {
        await opts.visit(item, summary, ecosystem);
        opts.onProgress?.(progress);
      } catch (err) {
        const error = errorMessage(err);
        opts.onError(item, summary, error, ecosystem);
        opts.onProgress?.({ ...progress, error });
      }
    }
    await opts.finish?.(ecosystem, summary);
    summaries.push(summary);
  }
  return summaries;
}
