import { MATRIX_SIGNALS, type EcosystemId } from "../../../types.ts";
import { defineCsv, type CsvColumn } from "../../shared/csv.ts";
import { PAPER_SIGNAL_KEY, pct1, type AggregateOutput } from "./context.ts";

interface QuarterRow {
  index: number;
  quarter: string;
}

/**
 * `paper/adoption_over_time_<signal>_<layer>.csv`: one file per layer and matrix signal, one row
 * per quarter anchor plus `Latest`, with each ecosystem's share and n. Ecosystems without the
 * mechanism, and quarters with no anchor release, are `nan`.
 */
export const paperAdoptionOverTime: AggregateOutput = (ctx) =>
  ctx.layers.flatMap((a) =>
    MATRIX_SIGNALS.map((s) => {
      const point = (q: string, e: EcosystemId) =>
        q === "Latest"
          ? a.matrix.find((m) => m.ecosystem === e && m.signal === s)
          : a.series.find((p) => p.quarter === q && p.ecosystem === e && p.signal === s);
      const shown = (q: string, e: EcosystemId) => {
        const av = ctx.meta(e).signals[s].availability;
        const p = point(q, e);
        return av !== "no_mechanism" && av !== "not_applicable" && p && p.n > 0 ? p : null;
      };
      const columns: CsvColumn<QuarterRow>[] = [
        ["q_index", (r) => r.index],
        ["quarter", (r) => r.quarter],
        ...ctx.ecosystems.flatMap((e): CsvColumn<QuarterRow>[] => [
          [e, (r) => (shown(r.quarter, e) ? pct1(shown(r.quarter, e)!.pct) : "nan")],
          [`${e}_n`, (r) => shown(r.quarter, e)?.n ?? 0],
        ]),
      ];
      const rows = [...a.quarters, "Latest"].map((quarter, index) => ({ index, quarter }));
      return defineCsv({
        file: `paper/adoption_over_time_${PAPER_SIGNAL_KEY[s]}_${a.layer}.csv`,
        description: "Quarterly adoption per ecosystem for one signal and layer.",
        format: "plain",
        columns,
      }).output(rows);
    }),
  );
