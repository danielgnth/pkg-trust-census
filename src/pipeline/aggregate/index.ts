/**
 * Step 4 (`aggregate`): 100% offline reduction of `packages.jsonl` + `signals.jsonl.gz` into
 * `aggregate.json` (one `LayerAggregate` per sample layer, see `layer.ts` and `sections/`) and the
 * CSV tables in `outputs/`. Ecosystem-agnostic: everything ecosystem-specific comes from the
 * `RegistryPlugin`, and its metadata is copied into `aggregate.json` (`meta.ts`) for `src-unverified/`.
 */

import {
  ECOSYSTEMS,
  SAMPLE_LAYERS,
  type LayerAggregate,
  type PackageRecord,
  type SampleLayer,
  type SignalPoint,
  type SnapshotAggregate,
} from "../../types.ts";
import { readGzipJsonl, readJsonl } from "../shared/files.ts";
import { jsonOutput, writeOutputs, type OutputFile } from "../shared/output.ts";
import { OUT, outDir, packagesJsonlPath, signalsJsonlGzPath } from "../shared/paths.ts";
import { loadDrawRecords } from "../shared/sample.ts";
import { loadSnapshot } from "../shared/snapshot.ts";
import { count } from "../shared/util.ts";
import { computeLayerAggregate } from "./layer.ts";
import { metaFor } from "./meta.ts";
import { AGGREGATE_OUTPUTS, outputContext } from "./outputs/index.ts";

export { computeLayerAggregate };

export async function runAggregate(snapshotId: string): Promise<SnapshotAggregate> {
  const asOf = new Date((await loadSnapshot(snapshotId)).asOf);
  const packages = await readJsonl<PackageRecord>(packagesJsonlPath(snapshotId));
  const signals = await readGzipJsonl<SignalPoint>(signalsJsonlGzPath(snapshotId));

  const layers: Partial<Record<SampleLayer, LayerAggregate>> = {};
  for (const layer of SAMPLE_LAYERS.filter((l) => packages.some((p) => p.layers.includes(l)))) {
    layers[layer] = computeLayerAggregate(snapshotId, layer, asOf, packages, signals);
  }
  const agg: SnapshotAggregate = {
    snapshotId,
    asOf: asOf.toISOString(),
    ecosystems: metaFor(ECOSYSTEMS.filter((e) => packages.some((p) => p.ecosystem === e))),
    layers,
    overlap: overlap(packages),
  };

  const outputs: OutputFile[] = [jsonOutput(OUT.aggregate, agg)];
  const ctx = outputContext(agg, packages, signals);
  if (ctx) outputs.push(...AGGREGATE_OUTPUTS.flatMap((render) => render(ctx)));
  if (layers.random) {
    const draws = await loadDrawRecords(snapshotId);
    if (draws.length > 0) outputs.push(jsonOutput("random/draw.json", { snapshot_id: snapshotId, draws }));
  }
  await writeOutputs(outDir(snapshotId), outputs);
  return agg;
}

/** Per ecosystem: packages in the top layer, the random layer, and both. */
function overlap(packages: readonly PackageRecord[]): SnapshotAggregate["overlap"] {
  return ECOSYSTEMS.flatMap((ecosystem) => {
    const mine = packages.filter((p) => p.ecosystem === ecosystem);
    if (mine.length === 0) return [];
    const inLayer = (l: SampleLayer) => (p: PackageRecord) => p.layers.includes(l);
    return [
      {
        ecosystem,
        top: count(mine, inLayer("top")),
        random: count(mine, inLayer("random")),
        both: count(mine, (p) => inLayer("top")(p) && inLayer("random")(p)),
      },
    ];
  });
}
