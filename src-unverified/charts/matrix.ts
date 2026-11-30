/** `matrix-<layer>.svg`: the latest-release adoption matrix, one cell per ecosystem and matrix signal. */

import * as Plot from "@observablehq/plot";
import { MATRIX_SIGNALS, type LayerAggregate, type MatrixCell, type MatrixSignalId } from "../../src/types.ts";
import type { Ecosystems } from "../shared.ts";
import { figure, plot } from "./figure.ts";
import { INK, INK_2, LAYER_LABEL, NEUTRAL, pctText, RAMP, SIGNAL_LABEL } from "./style.ts";

export function matrixSvg(agg: LayerAggregate, eco: Ecosystems): string {
  const ecosystems = eco.ids.filter((e) => agg.matrix.some((c) => c.ecosystem === e));
  const step = (p: number) => Math.min(RAMP.length - 1, Math.floor(p * RAMP.length));
  const cells = agg.matrix
    .filter(
      (c): c is MatrixCell & { signal: MatrixSignalId } =>
        ecosystems.includes(c.ecosystem) && (MATRIX_SIGNALS as readonly string[]).includes(c.signal),
    )
    .map((c) => {
      const col = SIGNAL_LABEL[c.signal];
      const row = eco.label(c.ecosystem);
      const title = `${row} · ${col}: ${c.availability} · true ${c.t}, false ${c.f}, unknown ${c.u} of ${c.n}`;
      if (c.signal === "trusted_publishing" && !eco.meta(c.ecosystem).hasUpload) {
        return { col, row, fill: NEUTRAL, ink: INK_2, label: "n/a: forge publishes", title, quiet: true };
      }
      // Distinct reasons for an empty cell: no such mechanism, a registry that does not expose
      // it, one that does not apply, and no measured release at all (not "no mechanism").
      const empty =
        c.availability === "no_mechanism"
          ? "no mechanism"
          : c.availability === "not_exposed"
            ? "not exposed"
            : c.availability === "not_applicable"
              ? "n/a"
              : null;
      if (empty || c.n === 0 || c.pct == null) {
        return { col, row, fill: NEUTRAL, ink: INK_2, label: empty ?? "no data", title, quiet: true };
      }
      const bound = c.availability === "inferred" && c.u > 0 ? "≥ " : "";
      const label = `${bound}${pctText(c.pct)} (${c.t}/${c.n})`;
      return {
        col,
        row,
        fill: RAMP[step(c.pct)]!,
        ink: step(c.pct) >= 6 ? "#ffffff" : INK,
        label,
        title,
        quiet: false,
      };
    });

  const panel = plot({
    width: 140 + MATRIX_SIGNALS.length * 196 + 16,
    height: 44 + ecosystems.length * 52,
    marginTop: 44,
    marginLeft: 140,
    marginRight: 16,
    marginBottom: 0,
    x: { domain: MATRIX_SIGNALS.map((s) => SIGNAL_LABEL[s]), padding: 0, axis: null },
    y: { domain: ecosystems.map((e) => eco.label(e)), padding: 0, axis: null },
    marks: [
      Plot.axisX({ anchor: "top", tickSize: 0, fontSize: 11, fontWeight: 600, fill: INK_2, label: null }),
      Plot.axisY({ tickSize: 0, tickPadding: 10, fontSize: 12, fill: INK, label: null }),
      Plot.cell(cells, { x: "col", y: "row", fill: "fill", inset: 3, rx: 4, title: "title" }),
      Plot.text(
        cells.filter((c) => !c.quiet),
        { x: "col", y: "row", text: "label", fill: "ink", fontSize: 12.5, fontWeight: 600 },
      ),
      Plot.text(
        cells.filter((c) => c.quiet),
        { x: "col", y: "row", text: "label", fill: "ink", fontSize: 11 },
      ),
    ],
  });

  return figure({
    title: `Trusted publishing and signed claim strength (${LAYER_LABEL[agg.layer]})`,
    subtitle: `Latest release · snapshot ${agg.snapshotId} (${agg.asOf.slice(0, 10)})`,
    panels: [panel],
    notes: ["≥ marks an inferred lower bound where unknown counts against adoption."],
  });
}
