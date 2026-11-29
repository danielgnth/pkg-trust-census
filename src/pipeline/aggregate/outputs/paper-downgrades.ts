import type { TrustDowngradeCell } from "../../../types.ts";
import { defineCsv } from "../../shared/csv.ts";
import { ecosystemLayerColumns, layerRows, pct1, type AggregateOutput, type LayerRow } from "./context.ts";

/** `paper/downgrades.csv`: latest releases with weaker trust evidence than an earlier one. */
export const paperDowngrades: AggregateOutput = (ctx) => [
  defineCsv<LayerRow<TrustDowngradeCell>>({
    file: "paper/downgrades.csv",
    description: "Trust downgrades of latest releases; lower_bound marks histories limited to stored releases.",
    format: "plain",
    columns: [
      ...ecosystemLayerColumns<TrustDowngradeCell>(ctx),
      ["lower_bound", (r) => (r.cell.scope === "all releases" ? 0 : 1)],
      ["n", (r) => r.cell.n],
      ["downgrades", (r) => r.cell.t],
      ["had_earlier_evidence", (r) => r.cell.withPriorEvidence],
      ["pct", (r) => pct1(r.cell.pct)],
      ["pct_lo", (r) => pct1(r.cell.lo)],
      ["pct_hi", (r) => pct1(r.cell.hi)],
    ],
  }).output(layerRows(ctx, (a) => a.trustDowngrades)),
];
