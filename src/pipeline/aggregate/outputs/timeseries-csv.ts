import type { SeriesPoint } from "../../../types.ts";
import { defineCsv } from "../../shared/csv.ts";
import { layerRows, type AggregateOutput, type LayerRow } from "./context.ts";
import { isMatrixSignal } from "./matrix-csv.ts";

/** `timeseries.csv`: matrix-signal adoption among each quarter's anchor releases, both layers. */
export const timeseriesCsv: AggregateOutput = (ctx) => [
  defineCsv<LayerRow<SeriesPoint>>({
    file: "timeseries.csv",
    description: "One quarter × ecosystem × matrix signal of one layer: counts, share, Wilson interval.",
    format: "fixed4",
    columns: [
      ["layer", (r) => r.layer.layer],
      ["quarter", (r) => r.cell.quarter],
      ["ecosystem", (r) => r.cell.ecosystem],
      ["signal", (r) => r.cell.signal],
      ["n", (r) => r.cell.n],
      ["true", (r) => r.cell.t],
      ["false", (r) => r.cell.f],
      ["unknown", (r) => r.cell.u],
      ["pct", (r) => r.cell.pct],
      ["pct_lo", (r) => r.cell.lo],
      ["pct_hi", (r) => r.cell.hi],
      ["pct_known", (r) => r.cell.pctKnown],
    ],
  }).output(layerRows(ctx, (a) => a.series.filter((p) => isMatrixSignal(p.signal)))),
];
