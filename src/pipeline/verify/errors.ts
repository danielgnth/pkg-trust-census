/** Collects verification failures: every one is counted, the first 50 are kept for the report. */
export class ErrorLog {
  total = 0;
  readonly first: string[] = [];
  /** Bound, so it can be passed around as a callback. */
  readonly push = (msg: string): void => {
    this.total++;
    if (this.first.length < 50) this.first.push(msg);
  };
}

/** `true` / `false` / `unknown` counts of a set of signal rows (independent of `core/stats.ts`). */
export function valueCounts(rows: ReadonlyArray<{ value: string }>): { n: number; t: number; f: number; u: number } {
  let t = 0;
  let f = 0;
  let u = 0;
  for (const r of rows) {
    if (r.value === "true") t++;
    else if (r.value === "false") f++;
    else if (r.value === "unknown") u++;
  }
  return { n: rows.length, t, f, u };
}
