/** `layers.svg`: top vs random sample shares with intervals, per ecosystem and matrix signal. */

import * as Plot from "@observablehq/plot";
import { MATRIX_SIGNALS, type LayerAggregate, type MatrixCell, type MatrixSignalId } from "../../src/types.ts";
import type { Ecosystems } from "../shared.ts";
import { figure, plot } from "./figure.ts";
import { GRID, INK, MUTED, OUTLINE, pctText, QUARTILES, RAMP, SIGNAL_LABEL, SURFACE } from "./style.ts";

export function layersSvg(top: LayerAggregate, random: LayerAggregate, eco: Ecosystems): string {
  const randomCells = new Map(random.matrix.map((c) => [`${c.ecosystem}/${c.signal}`, c]));
  const rows = top.matrix
    .filter(
      (c): c is MatrixCell & { signal: MatrixSignalId } =>
        (MATRIX_SIGNALS as readonly string[]).includes(c.signal) &&
        (c.availability === "observable" || c.availability === "inferred") &&
        randomCells.has(`${c.ecosystem}/${c.signal}`),
    )
    .flatMap((c) => {
      const r = randomCells.get(`${c.ecosystem}/${c.signal}`);
      if (!r || c.pct == null || r.pct == null || c.lo == null || c.hi == null || r.lo == null || r.hi == null) {
        return [];
      }
      const tb = c.availability === "inferred" && c.u > 0 ? "≥ " : "";
      const rb = r.availability === "inferred" && r.u > 0 ? "≥ " : "";
      return [
        {
          label: `${SIGNAL_LABEL[c.signal]} · ${eco.label(c.ecosystem)}`,
          topPct: c.pct,
          topLo: c.lo,
          topHi: c.hi,
          randomPct: r.pct,
          randomLo: r.lo,
          randomHi: r.hi,
          summary: `top ${tb}${pctText(c.pct)} vs random ${rb}${pctText(r.pct)}`,
        },
      ];
    });

  const TOP_COLOR = RAMP[10]!;
  const RANDOM_COLOR = "#eb6834";
  const panel = plot({
    width: 250 + 340 + 260,
    height: 24 + rows.length * 26,
    marginTop: 24,
    marginLeft: 250,
    marginRight: 260,
    marginBottom: 0,
    x: { domain: [0, 1], axis: null },
    y: { type: "band", domain: rows.map((r) => r.label), padding: 0, axis: null },
    marks: [
      Plot.axisX({ anchor: "top", ticks: QUARTILES, tickFormat: "%", tickSize: 0, fontSize: 10, fill: MUTED, label: null }),
      Plot.axisY({ tickSize: 0, tickPadding: 10, fontSize: 11, fill: INK, label: null }),
      Plot.ruleX(rows.flatMap((r) => QUARTILES.map((x) => ({ x, y: r.label }))), { x: "x", y: "y", stroke: GRID }),
      Plot.link(rows, { x1: "randomPct", x2: "topPct", y1: "label", y2: "label", stroke: OUTLINE, strokeWidth: 2 }),
      Plot.link(rows, { x1: "topLo", x2: "topHi", y1: "label", y2: "label", dy: -3, stroke: TOP_COLOR, strokeWidth: 2.5 }),
      Plot.link(rows, { x1: "randomLo", x2: "randomHi", y1: "label", y2: "label", dy: 3, stroke: RANDOM_COLOR, strokeWidth: 2.5 }),
      Plot.dot(rows, { x: "topPct", y: "label", dy: -3, r: 4, fill: TOP_COLOR, stroke: SURFACE, strokeWidth: 1.5 }),
      Plot.dot(rows, { x: "randomPct", y: "label", dy: 3, r: 4, fill: RANDOM_COLOR, stroke: SURFACE, strokeWidth: 1.5 }),
      Plot.text(rows, { x: 1, y: "label", dx: 12, textAnchor: "start", fontSize: 10.5, fill: INK, text: "summary" }),
    ],
  });

  return figure({
    title: "Top packages vs. random active packages (latest release)",
    subtitle: `95% Wilson intervals · snapshot ${top.snapshotId}`,
    legend: [
      { label: "top packages", fill: TOP_COLOR },
      { label: "random active packages", fill: RANDOM_COLOR },
    ],
    panels: [panel],
  });
}
