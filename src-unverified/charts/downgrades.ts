/** `downgrades.svg`: trust-downgrade shares with intervals, per ecosystem and layer. */

import * as Plot from "@observablehq/plot";
import type { LayerAggregate } from "../../src/types.ts";
import type { Ecosystems } from "../shared.ts";
import { figure, plot } from "./figure.ts";
import { GRID, INK, MUTED, pctSmall, RAMP, SURFACE } from "./style.ts";

export function downgradesSvg(top: LayerAggregate, random: LayerAggregate | null, eco: Ecosystems): string {
  const aggs = [top, random].filter((a): a is LayerAggregate => a !== null);
  const ecosystems = eco.ids.filter((e) => aggs.some((a) => a.trustDowngrades.some((d) => d.ecosystem === e)));
  const rows = ecosystems.flatMap((e) =>
    aggs.flatMap((a) => {
      const d = a.trustDowngrades.find((x) => x.ecosystem === e);
      if (!d || d.pct == null || d.lo == null || d.hi == null) return [];
      const bound = d.scope === "stored releases" ? "≥ " : "";
      return [
        {
          row: `${eco.label(e)} · ${a.layer}`,
          layer: a.layer,
          pct: d.pct,
          lo: d.lo,
          hi: d.hi,
          text: `${bound}${pctSmall(d.pct)} (${d.t}/${d.n}) · ${d.withPriorEvidence} with earlier evidence`,
        },
      ];
    }),
  );
  const max = Math.max(0.02, Math.ceil(Math.max(...rows.map((r) => r.hi)) * 100) / 100);
  const ticks = Array.from({ length: Math.round(max * 100) + 1 }, (_, i) => i / 100);
  const TOP_COLOR = RAMP[10]!;
  const RANDOM_COLOR = "#eb6834";

  const panel = plot({
    width: 170 + 340 + 280,
    height: 20 + rows.length * 24,
    marginTop: 20,
    marginLeft: 170,
    marginRight: 280,
    marginBottom: 0,
    x: { domain: [0, max], axis: null },
    y: { type: "band", domain: rows.map((r) => r.row), padding: 0, axis: null },
    marks: [
      Plot.axisX({ anchor: "top", ticks, tickFormat: (t: number) => `${Math.round(t * 100)}%`, tickSize: 0, fontSize: 10, fill: MUTED, label: null }),
      Plot.ruleX(ticks, { stroke: GRID }),
      Plot.axisY({ tickSize: 0, tickPadding: 10, fontSize: 11, fill: INK, label: null }),
      Plot.link(rows, { x1: "lo", x2: "hi", y1: "row", y2: "row", stroke: (r) => (r.layer === "top" ? TOP_COLOR : RANDOM_COLOR), strokeWidth: 2.5 }),
      Plot.dot(rows, { x: "pct", y: "row", r: 4, fill: (r) => (r.layer === "top" ? TOP_COLOR : RANDOM_COLOR), stroke: SURFACE, strokeWidth: 1.5 }),
      Plot.text(rows, { x: max, y: "row", dx: 10, textAnchor: "start", fontSize: 10.5, fill: INK, text: "text" }),
    ],
  });

  return figure({
    title: "Trust downgrades of the latest release",
    subtitle: `Snapshot ${top.snapshotId}`,
    legend: [
      { label: "top packages", fill: TOP_COLOR },
      ...(random ? [{ label: "random active packages", fill: RANDOM_COLOR }] : []),
    ],
    panels: [panel],
  });
}
