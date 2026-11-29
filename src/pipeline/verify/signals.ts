/**
 * Per-signal checks that need no response bodies: availability shape, temporal bounds of quarter
 * anchors and latest releases, rule re-derivation, witness binding, and the claim ladder
 * (`source_named` implies `signed`). Also groups every trace by the cached response it cites.
 */

import type { FieldTrace, SignalPoint } from "../../types.ts";
import type { ErrorLog } from "./errors.ts";
import { quarterCloseMs, recomputeSignalValue } from "./rules.ts";
import { checkWitnessVersionBinding } from "./witness.ts";

export interface TraceRef {
  signal: SignalPoint;
  trace: FieldTrace;
}

export interface TimeBounds {
  asOfMs: number;
  /** Latest releases may be published up to the end of the run (`finishedAt`). */
  latestCeilingMs: number;
  /** Start of the 36-month activity window. */
  windowStartMs: number;
}

const where = (s: SignalPoint) => `${s.ecosystem}/${s.package}@${s.version}`;

export function checkSignals(
  signals: readonly SignalPoint[],
  bounds: TimeBounds,
  log: ErrorLog,
): { tracesByCacheKey: Map<string, TraceRef[]>; fieldTraces: number; signalsReDerived: number } {
  const tracesByCacheKey = new Map<string, TraceRef[]>();
  let fieldTraces = 0;
  let signalsReDerived = 0;

  for (const s of signals) {
    checkShape(s, log);
    checkTimes(s, bounds, log);

    const expected = recomputeSignalValue(s, bounds.windowStartMs);
    if (expected === null) {
      log.push(`${where(s)} ${s.signal}: unknown or unverifiable ruleId '${s.ruleId}'`);
    } else {
      signalsReDerived++;
      if (expected !== s.value) {
        log.push(`rule re-derivation mismatch on ${where(s)} (${s.ruleId}): stored=${s.value}, recomputed=${expected}`);
      }
    }

    for (const trace of s.traces) {
      fieldTraces++;
      checkWitnessVersionBinding(s, trace, log.push);
      const refs = tracesByCacheKey.get(trace.cacheKey);
      if (refs) refs.push({ signal: s, trace });
      else tracesByCacheKey.set(trace.cacheKey, [{ signal: s, trace }]);
    }
  }

  checkLadder(signals, log);
  return { tracesByCacheKey, fieldTraces, signalsReDerived };
}

/** Observable / inferred signals carry traces; the other availabilities carry none and a fixed value. */
function checkShape(s: SignalPoint, log: ErrorLog): void {
  if (s.availability === "observable" || s.availability === "inferred") {
    if (s.traces.length === 0) log.push(`${where(s)} ${s.signal}: ${s.availability} signal has 0 traces`);
  } else if (s.availability === "not_exposed") {
    if (s.value !== "unknown" || s.traces.length > 0) {
      log.push(`${where(s)} ${s.signal}: not_exposed must have value=unknown and 0 traces`);
    }
  } else if (s.value !== "false" || s.traces.length > 0) {
    log.push(`${where(s)} ${s.signal}: ${s.availability} must have value=false and 0 traces`);
  }
  if (s.version && /^0\.0\.1-security(\.\d+)?$/.test(s.version)) {
    log.push(`${where(s)}: npm security placeholder leaked into signals`);
  }
}

/** A quarter anchor was published by its quarter's close; the latest release by the end of the run. */
function checkTimes(s: SignalPoint, b: TimeBounds, log: ErrorLog): void {
  if (s.scope !== "release" || !s.publishedAt) return;
  const pubMs = Date.parse(s.publishedAt);
  if (!Number.isFinite(pubMs)) return;
  for (const q of s.quarterAnchors) {
    const closeMs = quarterCloseMs(q);
    if (closeMs === null || closeMs > b.asOfMs || pubMs > closeMs) {
      log.push(`${where(s)}: anchor ${q} violated by publishedAt=${s.publishedAt}`);
    }
  }
  if (s.isLatest && pubMs > b.latestCeilingMs) {
    log.push(`${where(s)}: isLatest publishedAt=${s.publishedAt} > snapshot ceiling`);
  }
}

/** `source_named === "true"` implies `signed === "true"` on the same release. */
function checkLadder(signals: readonly SignalPoint[], log: ErrorLog): void {
  const byRelease = new Map<string, Partial<Record<string, string>>>();
  for (const s of signals) {
    if (s.scope !== "release") continue;
    const values = byRelease.get(where(s)) ?? {};
    values[s.signal] = s.value;
    byRelease.set(where(s), values);
  }
  for (const [k, v] of byRelease) {
    if (v.source_named === "true" && v.signed !== "true") {
      log.push(`${k}: ladder violation (source_named=true while signed=${v.signed})`);
    }
  }
}
