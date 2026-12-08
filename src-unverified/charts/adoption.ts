/** `adoption-<layer>.svg`: each matrix signal's adoption over the quarter anchors, one line per ecosystem. */

import * as Plot from "@observablehq/plot";
import { MATRIX_SIGNALS, type LayerAggregate, type SeriesPoint } from "../../src/types.ts";
import type { Ecosystems } from "../shared.ts";
import { figure, plot } from "./figure.ts";
import { colorOf, GRID, INK, LAYER_LABEL, MUTED, QUARTILES, SIGNAL_LABEL } from "./style.ts";

export function adoptionOverviewSvg(agg: LayerAggregate, eco: Ecosystems): string {
  const qs = [...agg.quarters, "Latest"];
  const panels = MATRIX_SIGNALS.map((signal, idx) => {
    const ecosystems = eco.ids.filter((e) => {
      const c = agg.matrix.find((m) => m.ecosystem === e && m.signal === signal);
      return c && (c.availability === "observable" || c.availability === "inferred");
    });
    const points: SeriesPoint[] = [
      ...agg.series.filter((s) => s.signal === signal && ecosystems.includes(s.ecosystem) && s.pct != null),
      ...ecosystems.flatMap((e) => {
        const m = agg.matrix.find((c) => c.ecosystem === e && c.signal === signal);
        return m && m.pct != null ? [{ ...m, quarter: "Latest" }] : [];
      }),
    ];
    const p = plot({
      width: 340,
      height: 240,
      marginTop: 28,
      marginLeft: 44,
      marginRight: 20,
      marginBottom: 28,
      x: { type: "point", domain: qs, padding: 0, axis: null },
      y: { domain: [0, 1], axis: null },
      color: { domain: eco.ids, range: eco.ids.map((e) => colorOf(eco, e)) },
      marks: [
        Plot.gridY(QUARTILES, { stroke: GRID }),
        Plot.axisY({ ticks: QUARTILES, tickFormat: "%", tickSize: 0, fontSize: 10, fill: MUTED, label: null }),
        Plot.axisX({
          ticks: [qs[0], qs[Math.floor((qs.length - 1) / 2)], "Latest"].filter((x): x is string => Boolean(x)),
          tickSize: 0,
          fontSize: 10,
          fill: MUTED,
          label: null,
        }),
        Plot.text([SIGNAL_LABEL[signal]], { frameAnchor: "top-left", dy: -14, fontSize: 12, fontWeight: 600, fill: INK }),
        Plot.line(points, { x: "quarter", y: "pct", stroke: "ecosystem", strokeWidth: 2 }),
      ],
    });
    return { ...p, x: idx * 350 };
  });

  return figure({
    title: `Trust-mechanism adoption over time (${LAYER_LABEL[agg.layer]})`,
    subtitle: `Quarterly anchor releases through Latest · snapshot ${agg.snapshotId}`,
    legend: eco.ids.map((e) => ({ label: eco.label(e), fill: colorOf(eco, e), line: true })),
    panels,
  });
}
