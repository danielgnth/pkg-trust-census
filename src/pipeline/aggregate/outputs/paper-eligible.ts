import type { EligibleCell } from "../../../types.ts";
import { defineCsv } from "../../shared/csv.ts";
import { ecosystemLayerColumns, layerRows, pct1, type AggregateOutput, type LayerRow } from "./context.ts";

/** `paper/eligible.csv`: adoption among all latest releases vs. those published since GA launch. */
export const paperEligible: AggregateOutput = (ctx) => [
  defineCsv<LayerRow<EligibleCell>>({
    file: "paper/eligible.csv",
    description: "Per mechanism: adoption among all latest releases and among releases since its launch.",
    format: "plain",
    columns: [
      ...ecosystemLayerColumns<EligibleCell>(ctx),
      ["mechanism", (r) => r.cell.mechanism],
      ["launch", (r) => r.cell.launch ?? "nan"],
      ["all_n", (r) => r.cell.all.n],
      ["all_true", (r) => r.cell.all.t],
      ["all_pct", (r) => pct1(r.cell.all.pct)],
      ["eligible_n", (r) => r.cell.eligible.n],
      ["eligible_true", (r) => r.cell.eligible.t],
      ["eligible_pct", (r) => pct1(r.cell.eligible.pct)],
      ["lower_bound", (r) => (r.cell.lowerBound ? 1 : 0)],
    ],
  }).output(layerRows(ctx, (a) => a.eligible)),
];
