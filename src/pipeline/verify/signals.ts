/**
 * Per-signal checks that need no response bodies: availability shape, temporal bounds of quarter
 * anchors and latest releases, rule re-derivation and the witness each rule reads, witness
 * binding, the claim ladder (`source_named` implies `signed`), one signal per key and a complete
 * set per measured package, and trust levels consistent with the latest release's own signals.
 * Also groups every trace by the cached response it cites.
 */

import {
  RELEASE_SIGNALS,
  TRUST_LEVELS,
  type EcosystemMeta,
  type FieldTrace,
  type PackageRecord,
  type SignalPoint,
} from "../../types.ts";
import type { ErrorLog } from "./errors.ts";
import { measured } from "./layer.ts";
import { quarterCloseMs, recomputeSignalValue, ruleWitnessError } from "./rules.ts";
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

    const witnessError = ruleWitnessError(s);
    if (witnessError) log.push(`${where(s)} ${s.signal}: ${witnessError}`);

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

const signalKey = (s: SignalPoint) => `${s.ecosystem}/${s.package}|${s.scope}|${s.version}|${s.signal}`;
const packageOf = (s: { ecosystem: string; package: string }) => `${s.ecosystem}/${s.package}`;

/**
 * Exactly one signal per (package, scope, version, signal); every signal belongs to a measured
 * package of `packages.jsonl`; and every measured package has each release signal for its latest
 * release plus its package-level `inactive_36m` and `token_lockout`. Without this, dropping or
 * duplicating rows would change the aggregate's counts while every remaining row still verifies.
 */
export function checkCompleteness(
  packages: readonly PackageRecord[],
  signals: readonly SignalPoint[],
  log: ErrorLog,
): void {
  const measuredPackages = new Map(packages.filter(measured).map((p) => [packageOf(p), p]));
  const seen = new Set<string>();
  const latestOf = new Map<string, Set<string>>();
  const packageSignals = new Map<string, Set<string>>();
  for (const s of signals) {
    const key = signalKey(s);
    if (seen.has(key)) log.push(`duplicate signal ${key}`);
    seen.add(key);
    const pkg = measuredPackages.get(packageOf(s));
    if (!pkg) {
      log.push(`${where(s)} ${s.signal}: signal for a package that is not measured in packages.jsonl`);
      continue;
    }
    if (s.scope === "release" && s.isLatest) {
      if (s.version !== pkg.latestVersion) {
        log.push(`${where(s)} ${s.signal}: isLatest, but packages.jsonl gives latest ${pkg.latestVersion}`);
      }
      const got = latestOf.get(packageOf(s)) ?? new Set();
      got.add(s.signal);
      latestOf.set(packageOf(s), got);
    } else if (s.scope === "package") {
      const got = packageSignals.get(packageOf(s)) ?? new Set();
      got.add(s.signal);
      packageSignals.set(packageOf(s), got);
    }
  }
  for (const [key, p] of measuredPackages) {
    if (p.latestVersion !== null) {
      const missing = RELEASE_SIGNALS.filter((sig) => !latestOf.get(key)?.has(sig));
      if (missing.length) log.push(`${key}@${p.latestVersion}: latest release lacks ${missing.join(", ")}`);
    }
    const missing = ["inactive_36m", "token_lockout"].filter((sig) => !packageSignals.get(key)?.has(sig));
    if (missing.length) log.push(`${key}: package signals lack ${missing.join(", ")}`);
  }
}

const SOURCE_LEVELS: readonly string[] = ["source_named", "trusted_publisher_source"];

/**
 * `trust_downgrade` details, beyond the value re-derived from them: valid levels, a prior version
 * exactly when there is prior evidence, the plug-in's history scope, and a latest level that
 * agrees with the latest release's own (verified) `signed`, `source_named`, and
 * `trusted_publishing` signals. So the latest level cannot be edited on its own; the prior level
 * is bound only to its traces, which `payloads.ts` checks field by field.
 */
export function checkTrustDowngrades(
  signals: readonly SignalPoint[],
  ecosystems: readonly EcosystemMeta[],
  log: ErrorLog,
): void {
  const latest = new Map<string, Partial<Record<string, string>>>();
  for (const s of signals) {
    if (s.scope !== "release" || !s.isLatest) continue;
    const v = latest.get(packageOf(s)) ?? {};
    v[s.signal] = s.value;
    latest.set(packageOf(s), v);
  }
  const levels: readonly string[] = TRUST_LEVELS;
  for (const s of signals) {
    if (s.signal !== "trust_downgrade") continue;
    const at = `${s.ecosystem}/${s.package} trust_downgrade`;
    const d = s.details ?? {};
    const latestLevel = d.latestLevel as string | undefined;
    const priorLevel = d.priorLevel as string | undefined;
    if (!latestLevel || !levels.includes(latestLevel) || !priorLevel || !levels.includes(priorLevel)) {
      log.push(`${at}: invalid trust levels ${latestLevel} / ${priorLevel}`);
      continue;
    }
    if ((priorLevel === "none") !== (d.priorVersion == null)) {
      log.push(`${at}: priorVersion ${d.priorVersion} inconsistent with priorLevel ${priorLevel}`);
    }
    const history = ecosystems.find((m) => m.id === s.ecosystem)?.trustHistory;
    if (!history || history.scope === null) {
      log.push(`${at}: plug-in keeps no trust history`);
    } else if (d.historyScope !== history.detailScope) {
      log.push(`${at}: historyScope ${d.historyScope}, plug-in declares ${history.detailScope}`);
    }
    const v = latest.get(packageOf(s)) ?? {};
    const sourceNamed = v.source_named === "true";
    const problems = [
      SOURCE_LEVELS.includes(latestLevel) && !sourceNamed && "a source-naming level without source_named=true",
      latestLevel === "signed" && v.signed !== "true" && "level signed without signed=true",
      latestLevel.startsWith("trusted_publisher") && v.trusted_publishing !== "true" &&
        "a trusted-publisher level without trusted_publishing=true",
      latestLevel === "none" && (v.signed === "true" || sourceNamed) && "level none on a signed release",
    ].filter(Boolean);
    for (const p of problems) log.push(`${at}: latest level ${latestLevel} is ${p}`);
  }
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
