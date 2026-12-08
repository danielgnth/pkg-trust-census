import type { ClaimTally } from "../../../types.ts";
import { defineCsv } from "../../shared/csv.ts";
import { ecosystemLayerColumns, layerRows, pct1, type AggregateOutput, type LayerRow } from "./context.ts";

const ladderN = (c: ClaimTally) => c.none + c.signed + c.sourceNamed + c.unknown;
const ladderPct = (c: ClaimTally, k: number) => pct1(ladderN(c) ? k / ladderN(c) : null);

/** `paper/claims.csv`: the signed-claim ladder of latest releases (counts and shares). */
export const paperClaims: AggregateOutput = (ctx) => [
  defineCsv<LayerRow<ClaimTally>>({
    file: "paper/claims.csv",
    description: "Signed-claim ladder (none, signed, source named, unknown) of latest releases.",
    format: "plain",
    columns: [
      ...ecosystemLayerColumns<ClaimTally>(ctx),
      ["n", (r) => ladderN(r.cell)],
      ["none", (r) => r.cell.none],
      ["signed", (r) => r.cell.signed],
      ["source_named", (r) => r.cell.sourceNamed],
      ["unknown", (r) => r.cell.unknown],
      ["none_pct", (r) => ladderPct(r.cell, r.cell.none)],
      ["signed_pct", (r) => ladderPct(r.cell, r.cell.signed)],
      ["source_named_pct", (r) => ladderPct(r.cell, r.cell.sourceNamed)],
      ["unknown_pct", (r) => ladderPct(r.cell, r.cell.unknown)],
    ],
  }).output(layerRows(ctx, (a) => a.claims)),
];
