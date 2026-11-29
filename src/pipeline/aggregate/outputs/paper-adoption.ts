import { MATRIX_SIGNALS, type EcosystemId } from "../../../types.ts";
import { defineCsv, type CsvColumn } from "../../shared/csv.ts";
import { PAPER_SIGNAL_KEY, pct1, type AggregateOutput } from "./context.ts";

/**
 * `paper/adoption.csv`: latest-release adoption, one row per ecosystem; for each layer and
 * matrix signal the share, Wilson interval, n, and whether it is an inferred lower bound.
 * Mechanisms an ecosystem lacks are `nan` (never 0%).
 */
export const paperAdoption: AggregateOutput = (ctx) => {
  const columns: CsvColumn<EcosystemId>[] = [
    ["eco_index", (e) => ctx.index(e)],
    ["ecosystem", (e) => ctx.label(e)],
  ];
  for (const a of ctx.layers) {
    for (const s of MATRIX_SIGNALS) {
      const key = `${PAPER_SIGNAL_KEY[s]}_${a.layer}`;
      const cell = (e: EcosystemId) => a.matrix.find((m) => m.ecosystem === e && m.signal === s);
      const absent = (e: EcosystemId) => {
        const c = cell(e);
        return !c || c.availability === "no_mechanism" || c.availability === "not_applicable";
      };
      columns.push(
        [key, (e) => (absent(e) ? "nan" : pct1(cell(e)!.pct))],
        [`${key}_lo`, (e) => (absent(e) ? "nan" : pct1(cell(e)!.lo))],
        [`${key}_hi`, (e) => (absent(e) ? "nan" : pct1(cell(e)!.hi))],
        [`${key}_n`, (e) => cell(e)?.n ?? 0],
        [`${key}_lower_bound`, (e) => (!absent(e) && cell(e)!.availability === "inferred" && cell(e)!.u > 0 ? 1 : 0)],
      );
    }
  }
  return [
    defineCsv({
      file: "paper/adoption.csv",
      description: "Latest-release adoption per ecosystem, per layer and matrix signal.",
      format: "plain",
      columns,
    }).output(ctx.ecosystems),
  ];
};
