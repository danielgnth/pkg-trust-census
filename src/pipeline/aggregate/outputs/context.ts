/**
 * What every aggregate output file is rendered from, and the formatting the LaTeX `pgfplots`
 * tables share. Outputs read ecosystem labels and availability from the aggregate's own
 * `ecosystems[]`, so they render whatever ecosystems the snapshot contains.
 */

import {
  SAMPLE_LAYERS,
  type EcosystemId,
  type EcosystemMeta,
  type LayerAggregate,
  type MatrixSignalId,
  type PackageRecord,
  type SignalPoint,
  type SnapshotAggregate,
} from "../../../types.ts";
import type { OutputFile } from "../../shared/output.ts";
import { packageKey } from "../../shared/util.ts";
import { isMeasured } from "../input.ts";

export interface OutputContext {
  agg: SnapshotAggregate;
  /** The layers drawn, in `SAMPLE_LAYERS` order: the column / row groups of every table. */
  layers: LayerAggregate[];
  /** Every ecosystem in the snapshot, in `ECOSYSTEMS` order; `eco_index` in the paper tables. */
  ecosystems: EcosystemId[];
  meta(e: EcosystemId): EcosystemMeta;
  label(e: EcosystemId): string;
  index(e: EcosystemId): number;
  packages: readonly PackageRecord[];
  signals: readonly SignalPoint[];
}

/** One aggregate result: the file(s) it renders. */
export type AggregateOutput = (ctx: OutputContext) => OutputFile[];

export function outputContext(
  agg: SnapshotAggregate,
  packages: readonly PackageRecord[],
  signals: readonly SignalPoint[],
): OutputContext | null {
  const layers = SAMPLE_LAYERS.flatMap((l) => (agg.layers[l] ? [agg.layers[l]] : []));
  if (layers.length === 0) return null;
  // All ecosystems, not only the first layer's: one that failed in `top` but was drawn in
  // `random` still needs its own `eco_index` (and a `nan` top row).
  const ecosystems = agg.ecosystems.map((m) => m.id);
  const byId = new Map(agg.ecosystems.map((m) => [m.id, m]));
  const meta = (e: EcosystemId) => byId.get(e)!;
  return {
    agg,
    layers,
    ecosystems,
    meta,
    label: (e) => meta(e).label,
    index: (e) => ecosystems.indexOf(e),
    packages,
    signals,
  };
}

/** Legacy `pgfplots` column / file-name keys, so existing LaTeX figures compile unchanged. */
export const PAPER_SIGNAL_KEY: Record<MatrixSignalId, string> = {
  trusted_publishing: "identity_publish",
  signed: "signed_claim",
  source_named: "source_named",
};

/** A share as a percentage with one decimal (`44.4`), or `nan` for `pgfplots` to skip. */
export const pct1 = (p: number | null | undefined): string =>
  p == null ? "nan" : (Math.round(p * 1000) / 10).toFixed(1);

/**
 * Signals of measured packages only (`isMeasured`), the rows every aggregate section counts, so
 * the per-package CSVs list exactly what the aggregate sums.
 */
export function measuredSignals(ctx: OutputContext): SignalPoint[] {
  const measured = new Set(ctx.packages.filter(isMeasured).map(packageKey));
  return ctx.signals.filter((s) => measured.has(packageKey(s)));
}

/** `layer`'s space-separated layer list per package, for the per-package CSVs. */
export function layersByPackage(packages: readonly PackageRecord[]): (s: SignalPoint) => string {
  const layers = new Map(packages.map((p) => [`${p.ecosystem}/${p.package}`, p.layers.join(" ")]));
  return (s) => layers.get(`${s.ecosystem}/${s.package}`) ?? "";
}

/** One cell of a per-layer section, with the layer it came from. */
export type LayerRow<T> = { layer: LayerAggregate; cell: T };

/** Rows of every layer for one aggregate section, top first. */
export const layerRows = <T>(ctx: OutputContext, pick: (a: LayerAggregate) => readonly T[]): LayerRow<T>[] =>
  ctx.layers.flatMap((layer) => pick(layer).map((cell) => ({ layer, cell })));

/** The leading `eco_index, ecosystem, layer` columns of the per-layer `paper/` tables. */
export const ecosystemLayerColumns = <T extends { ecosystem: EcosystemId }>(ctx: OutputContext) =>
  [
    ["eco_index", (r: LayerRow<T>) => ctx.index(r.cell.ecosystem)],
    ["ecosystem", (r: LayerRow<T>) => ctx.label(r.cell.ecosystem)],
    ["layer", (r: LayerRow<T>) => r.layer.layer],
  ] as const;
