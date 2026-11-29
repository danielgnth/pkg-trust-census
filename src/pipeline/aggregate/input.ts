/**
 * What every aggregate section reads for one sample layer: the layer's packages, and the signals
 * of those packages that were measured (a package, with kept versions, extracted without error).
 */

import { quarterBoundaries } from "../../core/versions.ts";
import {
  ECOSYSTEMS,
  type EcosystemId,
  type PackageRecord,
  type SampleLayer,
  type SignalId,
  type SignalPoint,
} from "../../types.ts";
import { groupBy, packageKey } from "../shared/util.ts";

export interface LayerInput {
  snapshotId: string;
  layer: SampleLayer;
  asOf: Date;
  /** Quarter labels (`2024Q1`, ...) the series are anchored on. */
  quarters: string[];
  /** Ecosystems with packages in this layer, in `ECOSYSTEMS` order. */
  present: EcosystemId[];
  /** Every package of the layer, measured or not. */
  packages: PackageRecord[];
  /** Release-scope signals of measured packages. */
  release: SignalPoint[];
  /** Package-scope signals of measured packages. */
  packageLevel: SignalPoint[];
}

/** A package counts toward adoption when it is a package, has kept versions, and extracted cleanly. */
export const isMeasured = (p: PackageRecord): boolean =>
  p.notPackage === null && p.keptVersionCount > 0 && p.extractError === null;

export function layerInput(
  snapshotId: string,
  layer: SampleLayer,
  asOf: Date,
  allPackages: readonly PackageRecord[],
  allSignals: readonly SignalPoint[],
): LayerInput {
  const packages = allPackages.filter((p) => p.layers.includes(layer));
  const measured = new Set(packages.filter(isMeasured).map(packageKey));
  const signals = allSignals.filter((s) => measured.has(packageKey(s)));
  return {
    snapshotId,
    layer,
    asOf,
    quarters: quarterBoundaries(asOf).map((q) => q.label),
    present: ECOSYSTEMS.filter((e) => packages.some((p) => p.ecosystem === e)),
    packages,
    release: signals.filter((s) => s.scope === "release"),
    packageLevel: signals.filter((s) => s.scope === "package"),
  };
}

/** Signals grouped by `ecosystem|signal`; `rows(e, s)` is one group (empty if none). */
export function bySignal(signals: readonly SignalPoint[]): (e: EcosystemId, s: SignalId) => SignalPoint[] {
  const groups = groupBy(signals, (s) => `${s.ecosystem}|${s.signal}`);
  return (e, s) => groups.get(`${e}|${s}`) ?? [];
}
