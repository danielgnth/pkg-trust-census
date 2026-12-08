/** One sample layer's aggregate, assembled from the sections in `sections/`. */

import type { LayerAggregate, PackageRecord, SampleLayer, SignalPoint } from "../../types.ts";
import { layerInput } from "./input.ts";
import { activity, tokenLockout } from "./sections/activity.ts";
import { claims } from "./sections/claims.ts";
import { coverage } from "./sections/coverage.ts";
import { trustDowngrades } from "./sections/downgrades.ts";
import { eligible } from "./sections/eligible.ts";
import { matrix, series } from "./sections/matrix.ts";

export function computeLayerAggregate(
  snapshotId: string,
  layer: SampleLayer,
  asOf: Date,
  packages: readonly PackageRecord[],
  signals: readonly SignalPoint[],
): LayerAggregate {
  const input = layerInput(snapshotId, layer, asOf, packages, signals);
  return {
    snapshotId,
    layer,
    asOf: asOf.toISOString(),
    quarters: input.quarters,
    coverage: coverage(input),
    matrix: matrix(input),
    series: series(input),
    ...claims(input),
    trustDowngrades: trustDowngrades(input),
    eligible: eligible(input),
    activity: activity(input),
    tokenLockout: tokenLockout(input),
  };
}
