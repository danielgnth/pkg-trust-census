/**
 * Independent re-derivation of a cell's shares from its counts (restating `tallyCounts` in
 * `src/core/stats.ts` without importing it): `pct = t/n`, `pctKnown = t/(t+f)` (null for an
 * inferred signal with no observed negative), a 95% Wilson interval, and all-null shares for
 * availabilities with nothing to measure.
 */

import type { Availability, Counts } from "../../types.ts";
import type { ErrorLog } from "./errors.ts";

const Z = 1.959964;
const NOTHING_TO_MEASURE: readonly Availability[] = ["no_mechanism", "not_applicable", "not_exposed"];

function wilsonInterval(k: number, n: number): [number, number] | [null, null] {
  if (n === 0) return [null, null];
  const p = k / n;
  const z2 = Z * Z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [k === 0 ? 0 : Math.max(0, centre - half), k === n ? 1 : Math.min(1, centre + half)];
}

export function expectedShares(c: Counts, availability: Availability | undefined): Pick<Counts, "pct" | "pctKnown" | "lo" | "hi"> {
  if (availability && NOTHING_TO_MEASURE.includes(availability)) {
    return { pct: null, pctKnown: null, lo: null, hi: null };
  }
  const [lo, hi] = wilsonInterval(c.t, c.n);
  return {
    pct: c.n ? c.t / c.n : null,
    pctKnown: availability === "inferred" && c.f === 0 && c.u > 0 ? null : c.t + c.f ? c.t / (c.t + c.f) : null,
    lo,
    hi,
  };
}

const same = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) < 1e-12);

/** Logs each share of `c` that differs from what its counts and availability give. */
export function checkShares(where: string, c: Counts, availability: Availability | undefined, log: ErrorLog): void {
  const want = expectedShares(c, availability);
  for (const k of ["pct", "pctKnown", "lo", "hi"] as const) {
    if (!same(c[k], want[k])) log.push(`${where}: ${k}=${c[k]} but counts give ${want[k]}`);
  }
}
