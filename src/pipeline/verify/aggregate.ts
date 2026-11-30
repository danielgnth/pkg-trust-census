/**
 * Re-summation of `aggregate.json` straight from `packages.jsonl` + `signals.jsonl.gz`: every
 * ecosystem accounted for, overlap and coverage, then each layer's sections (`sections.ts`).
 */

import {
  ECOSYSTEMS,
  MATRIX_SIGNALS,
  RELEASE_SIGNALS,
  SAMPLE_LAYERS,
  type PackageRecord,
  type SignalPoint,
  type SnapshotAggregate,
} from "../../types.ts";
import type { ErrorLog } from "./errors.ts";
import { layerRows, measured } from "./layer.ts";
import { checkClaims, checkEligible, checkMatrix, checkPackageSections, checkSeries } from "./sections.ts";

export { checkAdoptionCsv } from "./paper.ts";

export interface AggregateCounts {
  matrixCellsVerified: number;
  seriesPointsVerified: number;
}

/** The ecosystems among `ids`, in `ECOSYSTEMS` order, as one comparable string. */
const inOrder = (ids: Iterable<string>) => {
  const set = new Set(ids);
  return ECOSYSTEMS.filter((e) => set.has(e)).join(",");
};

export function checkAggregate(
  agg: SnapshotAggregate,
  packages: readonly PackageRecord[],
  signals: readonly SignalPoint[],
  activitySince: string,
  log: ErrorLog,
): AggregateCounts {
  const counts: AggregateCounts = { matrixCellsVerified: 0, seriesPointsVerified: 0 };
  const present = inOrder(packages.map((p) => p.ecosystem));
  if (agg.ecosystems.map((m) => m.id).join(",") !== present) {
    log.push(`aggregate ecosystems != ecosystems in packages.jsonl (${present})`);
  }
  if (agg.overlap.map((o) => o.ecosystem).join(",") !== present) {
    log.push(`overlap ecosystems != ecosystems in packages.jsonl (${present})`);
  }
  for (const ov of agg.overlap) {
    const mine = packages.filter((p) => p.ecosystem === ov.ecosystem);
    const top = mine.filter((p) => p.layers.includes("top")).length;
    const random = mine.filter((p) => p.layers.includes("random")).length;
    const both = mine.filter((p) => p.layers.includes("top") && p.layers.includes("random")).length;
    if (top !== ov.top || random !== ov.random || both !== ov.both) log.push(`overlap mismatch for ${ov.ecosystem}`);
  }

  const meta = (e: string) => agg.ecosystems.find((m) => m.id === e);
  for (const layer of SAMPLE_LAYERS) {
    const rows = layerRows(layer, packages, signals);
    const a = agg.layers[layer];
    if (!a) {
      if (rows.packages.length > 0) log.push(`layer ${layer} has packages but no aggregate`);
      continue;
    }
    const inLayer = inOrder(rows.packages.map((p) => p.ecosystem));
    if (a.coverage.map((c) => c.ecosystem).join(",") !== inLayer) {
      log.push(`coverage ${layer}: ecosystems != packages in layer (${inLayer})`);
    }
    for (const cov of a.coverage) {
      const eco = rows.packages.filter((p) => p.ecosystem === cov.ecosystem);
      const n = (pred: (p: PackageRecord) => boolean) => eco.filter(pred).length;
      const want = {
        rankFrame:
          layer === "random" ? "random" : (eco.find((p) => p.topRankFrame)?.topRankFrame ?? meta(cov.ecosystem)?.rankFrame),
        sampled: eco.length,
        notPackages: n((p) => p.notPackage !== null),
        fetched: n((p) => p.fetchError === null),
        fetchErrors: n((p) => p.fetchError !== null),
        extracted: n(measured),
        extractErrors: n((p) => p.extractError !== null),
      };
      for (const [k, v] of Object.entries(want)) {
        if (cov[k as keyof typeof want] !== v) log.push(`coverage mismatch on ${layer} ${cov.ecosystem}: ${k}`);
      }
    }
    if (a.matrix.length !== a.coverage.length * RELEASE_SIGNALS.length) {
      log.push(`matrix ${layer}: ${a.matrix.length} cells, expected one per ecosystem and release signal`);
    }
    const cells = new Set(a.matrix.map((m) => `${m.ecosystem}/${m.signal}`));
    for (const cov of a.coverage) {
      for (const s of RELEASE_SIGNALS) {
        if (!cells.has(`${cov.ecosystem}/${s}`)) log.push(`matrix ${layer}: missing cell ${cov.ecosystem}/${s}`);
      }
    }
    for (const sig of MATRIX_SIGNALS) {
      if (!a.matrix.some((m) => m.signal === sig)) log.push(`missing matrix signal ${sig} in ${layer}`);
    }

    const ctx = { a, rows, meta, activitySince, log };
    counts.matrixCellsVerified += checkMatrix(ctx);
    counts.seriesPointsVerified += checkSeries(ctx);
    checkClaims(ctx);
    checkPackageSections(ctx);
    checkEligible(ctx);
  }
  return counts;
}
