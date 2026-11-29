/** `layers.csv`: each matrix signal's latest-release share in the top and random samples side by side. */

import { stringify } from "csv-stringify/sync";
import { MATRIX_SIGNALS, type LayerAggregate } from "../../src/types.ts";

export function renderLayersCsv(top: LayerAggregate, random: LayerAggregate | null): string {
  const randomMap = new Map(
    (random?.matrix ?? []).map((c) => [`${c.ecosystem}/${c.signal}`, c]),
  );
  return stringify(
    [
      [
        "ecosystem",
        "signal",
        "availability",
        "top_n",
        "top_true",
        "top_pct",
        "top_lo",
        "top_hi",
        "random_n",
        "random_true",
        "random_pct",
        "random_lo",
        "random_hi",
      ],
      ...top.matrix
        .filter((c) => (MATRIX_SIGNALS as readonly string[]).includes(c.signal))
        .map((c) => {
          const r = randomMap.get(`${c.ecosystem}/${c.signal}`);
          return [
            c.ecosystem,
            c.signal,
            c.availability,
            c.n,
            c.t,
            c.pct,
            c.lo,
            c.hi,
            r?.n ?? null,
            r?.t ?? null,
            r?.pct ?? null,
            r?.lo ?? null,
            r?.hi ?? null,
          ];
        }),
    ],
    {
      cast: {
        number: (v) => (Number.isInteger(v) ? String(v) : v.toFixed(4)),
      },
    },
  );
}