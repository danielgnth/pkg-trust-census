import type { ActivityCell } from "../../../types.ts";
import { defineCsv } from "../../shared/csv.ts";
import { ecosystemLayerColumns, layerRows, pct1, type AggregateOutput, type LayerRow } from "./context.ts";

/** `paper/activity.csv`: packages with no release in the 36 months before the snapshot. */
export const paperActivity: AggregateOutput = (ctx) => [
  defineCsv<LayerRow<ActivityCell>>({
    file: "paper/activity.csv",
    description: "Inactive packages (no release in 36 months) per ecosystem and layer.",
    format: "plain",
    columns: [
      ...ecosystemLayerColumns<ActivityCell>(ctx),
      ["n", (r) => r.cell.n],
      ["inactive", (r) => r.cell.t],
      ["undated", (r) => r.cell.u],
      ["pct", (r) => pct1(r.cell.pct)],
      ["pct_lo", (r) => pct1(r.cell.lo)],
      ["pct_hi", (r) => pct1(r.cell.hi)],
    ],
  }).output(layerRows(ctx, (a) => a.activity)),
];
