/**
 * `paper/adoption.csv` (the table the paper's adoption figure is drawn from) against the
 * aggregate it was rendered from: one row per ecosystem, and for every layer and matrix signal
 * the share, interval, n, and lower-bound flag, rounded as the paper prints them.
 */

import { parse as parseCsv } from "csv-parse/sync";
import { join } from "node:path";
import { MATRIX_SIGNALS, SAMPLE_LAYERS, type SnapshotAggregate } from "../../types.ts";
import type { ErrorLog } from "./errors.ts";

const COLUMN: Record<(typeof MATRIX_SIGNALS)[number], string> = {
  trusted_publishing: "identity_publish",
  signed: "signed_claim",
  source_named: "source_named",
};

const pct1 = (p: number | null) => (p === null ? "nan" : (Math.round(p * 1000) / 10).toFixed(1));

export async function checkAdoptionCsv(dir: string, agg: SnapshotAggregate, log: ErrorLog): Promise<void> {
  const file = Bun.file(join(dir, "paper", "adoption.csv"));
  if (!SAMPLE_LAYERS.some((l) => agg.layers[l])) return;
  if (!(await file.exists())) {
    log.push("paper/adoption.csv is missing");
    return;
  }
  const rows = parseCsv(await file.text(), { columns: true }) as Array<Record<string, string>>;
  const ecosystems = agg.ecosystems.map((m) => m.id);
  if (rows.length !== ecosystems.length) {
    log.push(`paper/adoption.csv row count (${rows.length}) != ecosystems (${ecosystems.length})`);
  }
  for (const [i, eco] of ecosystems.entries()) {
    const row = rows[i];
    if (!row) continue;
    if (row.eco_index !== String(i)) log.push(`paper/adoption.csv row ${i}: eco_index ${row.eco_index}`);
    for (const layer of SAMPLE_LAYERS) {
      const a = agg.layers[layer];
      if (!a) continue;
      for (const sig of MATRIX_SIGNALS) {
        const key = `${COLUMN[sig]}_${layer}`;
        const cell = a.matrix.find((m) => m.ecosystem === eco && m.signal === sig);
        const absent = !cell || cell.availability === "no_mechanism" || cell.availability === "not_applicable";
        const want: Record<string, string> = {
          [key]: absent ? "nan" : pct1(cell.pct),
          [`${key}_lo`]: absent ? "nan" : pct1(cell.lo),
          [`${key}_hi`]: absent ? "nan" : pct1(cell.hi),
          [`${key}_n`]: String(cell?.n ?? 0),
          [`${key}_lower_bound`]: !absent && cell.availability === "inferred" && cell.u > 0 ? "1" : "0",
        };
        for (const [col, expected] of Object.entries(want)) {
          if (row[col] !== expected) log.push(`paper/adoption.csv mismatch on ${eco} ${col}: csv=${row[col]}, expected=${expected}`);
        }
      }
    }
  }
}
