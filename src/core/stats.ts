/**
 * Registry-agnostic statistical helpers, Wilson intervals, trust-ladder downgrade
 * evaluation, and inactivity window evaluation.
 */

import {
  TRUST_LEVELS,
  type Availability,
  type Counts,
  type FieldTrace,
  type SignalValue,
  type TrustLevel,
} from "../types.ts";
import { activityWindowStart } from "./versions.ts";

const Z95 = 1.959964;

/** Two-sided 95% Wilson score interval for `k` successes in `n` trials. */
export function wilson(k: number, n: number, z = Z95): [number, number] | null {
  if (n === 0) return null;
  const p = k / n;
  const z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [k === 0 ? 0 : Math.max(0, centre - half), k === n ? 1 : Math.min(1, centre + half)];
}

export function tallyCounts(
  values: readonly SignalValue[],
  availability?: Availability,
): Counts {
  const t = values.filter((v) => v === "true").length;
  const f = values.filter((v) => v === "false").length;
  const u = values.length - t - f;
  if (
    availability === "no_mechanism" ||
    availability === "not_applicable" ||
    availability === "not_exposed"
  ) {
    return { n: values.length, t, f, u, pct: null, pctKnown: null, lo: null, hi: null };
  }
  const [lo, hi] = wilson(t, values.length) ?? [null, null];
  const pctKnown =
    availability === "inferred" && f === 0 && u > 0 ? null : t + f ? t / (t + f) : null;
  return {
    n: values.length,
    t,
    f,
    u,
    pct: values.length ? t / values.length : null,
    pctKnown,
    lo,
    hi,
  };
}

export interface TracedTrustRelease {
  version: string;
  publishedAt: string | null;
  prerelease: boolean;
  evidence: TrustLevel;
  traces: FieldTrace[];
}

export interface TrustHistoryResult {
  downgraded: boolean;
  latest: TrustLevel;
  prior: TrustLevel;
  priorVersion: string | null;
  traces: FieldTrace[];
}

const trustRank = (l: TrustLevel): number => TRUST_LEVELS.indexOf(l);

export function isTrustDowngrade(latest: TrustLevel, prior: TrustLevel): boolean {
  return trustRank(prior) > trustRank(latest);
}

/**
 * Compares `latestVersion` against all earlier releases up to `asOf` (excluding pre-releases
 * when `latestVersion` is stable) and returns the minimal witness trace set: `latest`'s traces
 * plus `priorVersion`'s traces when an earlier release carried non-`none` evidence.
 */
export function evaluateTrustHistory(
  releases: readonly TracedTrustRelease[],
  latestVersion: string | null,
  asOf?: Date,
): TrustHistoryResult | null {
  const latest = releases.find((r) => r.version === latestVersion);
  const at = latest?.publishedAt ? Date.parse(latest.publishedAt) : NaN;
  if (!latest || !Number.isFinite(at)) return null;
  const until = Math.min(at, asOf?.getTime() ?? Number.POSITIVE_INFINITY);

  let prior: TracedTrustRelease | null = null;
  for (const r of releases) {
    if (r === latest || r.evidence === "none" || (!latest.prerelease && r.prerelease)) continue;
    const t = r.publishedAt ? Date.parse(r.publishedAt) : NaN;
    if (!(t < at && t <= until)) continue;
    const better =
      !prior ||
      trustRank(r.evidence) > trustRank(prior.evidence) ||
      (r.evidence === prior.evidence && t < Date.parse(prior.publishedAt!));
    if (better) prior = r;
  }

  const priorLevel = prior?.evidence ?? "none";
  return {
    downgraded: isTrustDowngrade(latest.evidence, priorLevel),
    latest: latest.evidence,
    prior: priorLevel,
    priorVersion: prior?.version ?? null,
    traces: dedupeTraces([...latest.traces, ...(prior ? prior.traces : [])]),
  };
}

/**
 * Evaluates `inactive_36m` across all kept releases, tracing to the newest dated release.
 * `noReleases` witnesses the response that listed no releases at all: with nothing kept the
 * value is `unknown`, and an observable signal still needs a trace.
 */
export function evaluateInactivity(
  keptDates: ReadonlyArray<{ publishedAt: string | null; traces: FieldTrace[] }>,
  asOf: Date,
  noReleases: FieldTrace,
): { value: SignalValue; traces: FieldTrace[] } {
  if (keptDates.length === 0) return { value: "unknown", traces: [noReleases] };
  const since = activityWindowStart(asOf).getTime();
  let newest: { ms: number; traces: FieldTrace[] } | null = null;
  for (const k of keptDates) {
    const ms = k.publishedAt ? Date.parse(k.publishedAt) : NaN;
    if (Number.isFinite(ms) && (!newest || ms > newest.ms)) {
      newest = { ms, traces: k.traces };
    }
  }
  if (!newest) {
    return {
      value: "unknown",
      traces: dedupeTraces(keptDates.flatMap((k) => k.traces)),
    };
  }
  return {
    value: newest.ms < since ? "true" : "false",
    traces: dedupeTraces(newest.traces),
  };
}

export function dedupeTraces(traces: readonly FieldTrace[]): FieldTrace[] {
  const seen = new Set<string>();
  const out: FieldTrace[] = [];
  for (const t of traces) {
    const k = `${t.endpointId}|${t.cacheKey}|${t.field}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}
