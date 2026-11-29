import { MATRIX_SIGNALS, type MatrixCell } from "../../../types.ts";
import { defineCsv } from "../../shared/csv.ts";
import { layerRows, type AggregateOutput, type LayerRow } from "./context.ts";

export const isMatrixSignal = (signal: string) => (MATRIX_SIGNALS as readonly string[]).includes(signal);

/** `matrix.csv`: the latest-release adoption matrix (matrix signals only), both layers. */
export const matrixCsv: AggregateOutput = (ctx) => [
  defineCsv<LayerRow<MatrixCell>>({
    file: "matrix.csv",
    description: "One ecosystem × matrix signal cell of one layer: availability, counts, share, Wilson interval.",
    format: "fixed4",
    columns: [
      ["layer", (r) => r.layer.layer],
      ["ecosystem", (r) => r.cell.ecosystem],
      ["signal", (r) => r.cell.signal],
      ["availability", (r) => r.cell.availability],
      ["mandatory", (r) => r.cell.mandatory],
      ["n", (r) => r.cell.n],
      ["true", (r) => r.cell.t],
      ["false", (r) => r.cell.f],
      ["unknown", (r) => r.cell.u],
      ["pct", (r) => r.cell.pct],
      ["pct_lo", (r) => r.cell.lo],
      ["pct_hi", (r) => r.cell.hi],
      ["pct_known", (r) => r.cell.pctKnown],
    ],
  }).output(layerRows(ctx, (a) => a.matrix.filter((c) => isMatrixSignal(c.signal)))),
];

