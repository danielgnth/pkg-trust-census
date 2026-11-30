/**
 * Re-summation of each `LayerAggregate` section from the signal rows (`layer.ts`): counts, and
 * shares recomputed from counts (`shares.ts`). Restates `src/pipeline/aggregate/sections/`.
 */

import {
  ECOSYSTEMS,
  LAUNCH_SIGNAL,
  RELEASE_SIGNALS,
  TRUST_LEVELS,
  type Availability,
  type ClaimLevel,
  type EcosystemId,
  type EcosystemMeta,
  type LayerAggregate,
  type SignalPoint,
} from "../../types.ts";
import { valueCounts, type ErrorLog } from "./errors.ts";
import type { LayerRows } from "./layer.ts";
import { checkShares } from "./shares.ts";

export interface SectionContext {
  a: LayerAggregate;
  rows: LayerRows;
  meta: (e: string) => EcosystemMeta | undefined;
  /** Start of the 36-month activity window (ISO), as `activity[].since` must state it. */
  activitySince: string;
  log: ErrorLog;
}

/** Ecosystems with packages in the layer, in `ECOSYSTEMS` order (the aggregate's `present`). */
const presentIn = (rows: LayerRows) => ECOSYSTEMS.filter((e) => rows.packages.some((p) => p.ecosystem === e));

/**
 * A section has exactly the rows its signals call for: none missing, none extra, none twice.
 * The per-row checks only loop over rows the aggregate has, so a dropped row needs this.
 */
function expectKeys(where: string, got: readonly string[], want: Iterable<string>, log: ErrorLog): void {
  const wanted = new Set(want);
  const seen = new Set<string>();
  for (const k of got) {
    if (seen.has(k)) log.push(`${where}: duplicate row ${k}`);
    else if (!wanted.has(k)) log.push(`${where}: unexpected row ${k}`);
    seen.add(k);
  }
  for (const k of wanted) if (!seen.has(k)) log.push(`${where}: missing row ${k}`);
}

const sameCounts = (a: { n: number; t: number; f: number; u: number }, b: typeof a) =>
  a.n === b.n && a.t === b.t && a.f === b.f && a.u === b.u;
const availabilityOf = (ctx: SectionContext, e: string, signal: string): Availability | undefined =>
  ctx.meta(e)?.signals[signal as (typeof RELEASE_SIGNALS)[number]]?.availability;

export function checkMatrix({ a, rows, meta, log }: SectionContext): number {
  for (const cell of a.matrix) {
    const where = `matrix ${a.layer} ${cell.ecosystem}/${cell.signal}`;
    if (cell.t + cell.f + cell.u !== cell.n) log.push(`${where}: t+f+u != n`);
    const declared = meta(cell.ecosystem)?.signals[cell.signal]?.availability;
    if (declared !== cell.availability) log.push(`${where}: availability ${cell.availability}, plug-in declares ${declared}`);
    checkShares(where, cell, cell.availability, log);
    const latest = rows.rel(cell.ecosystem, cell.signal).filter((s) => s.isLatest);
    const drift = latest.find((s) => s.availability !== cell.availability);
    if (drift) log.push(`availability drift on ${a.layer} ${cell.ecosystem}/${cell.signal}: signal=${drift.availability}, matrix=${cell.availability}`);
    const c = valueCounts(latest);
    if (!sameCounts(c, cell)) {
      log.push(`matrix mismatch on ${a.layer} ${cell.ecosystem}/${cell.signal}: agg=(${cell.t}/${cell.f}/${cell.u} of ${cell.n}), signals=(${c.t}/${c.f}/${c.u} of ${c.n})`);
    }
  }
  return a.matrix.length;
}

export function checkSeries(ctx: SectionContext): number {
  const { a, rows, log } = ctx;
  const want = rows.release.flatMap((s) => s.quarterAnchors.map((q) => `${q} ${s.ecosystem}/${s.signal}`));
  expectKeys(`series ${a.layer}`, a.series.map((pt) => `${pt.quarter} ${pt.ecosystem}/${pt.signal}`), want, log);
  for (const pt of a.series) {
    const where = `series ${a.layer} ${pt.quarter} ${pt.ecosystem}/${pt.signal}`;
    if (pt.t + pt.f + pt.u !== pt.n) log.push(`${where}: t+f+u != n`);
    checkShares(where, pt, availabilityOf(ctx, pt.ecosystem, pt.signal), log);
    const anchored = rows.rel(pt.ecosystem, pt.signal).filter((s) => s.quarterAnchors.includes(pt.quarter));
    if (!sameCounts(valueCounts(anchored), pt)) log.push(`series mismatch on ${a.layer} ${pt.quarter} ${pt.ecosystem}/${pt.signal}`);
  }
  return a.series.length;
}

const level = (s: SignalPoint): ClaimLevel => (s.details?.claimLevel ?? "unknown") as ClaimLevel;

/** The claim ladder of latest releases and of each quarter's anchors, and the shares built on it. */
export function checkClaims(ctx: SectionContext): void {
  const { a, rows, log } = ctx;
  const signing = presentIn(rows).filter((e) => ctx.meta(e)?.hasSigning);
  expectKeys(`claims ${a.layer}`, a.claims.map((c) => c.ecosystem), signing, log);
  expectKeys(
    `claimSeries ${a.layer}`,
    a.claimSeries.map((c) => `${c.quarter} ${c.ecosystem}`),
    signing.flatMap((e) => rows.rel(e, "source_named").flatMap((s) => s.quarterAnchors.map((q) => `${q} ${e}`))),
    log,
  );
  expectKeys(
    `claimSplit ${a.layer}`,
    a.claimSplit.map((sp) => `${sp.ecosystem} ${sp.scope}`),
    signing.flatMap((e) => [`${e} latest`, `${e} stored`]),
    log,
  );
  const checkTally = (where: string, c: LayerAggregate["claims"][number], ladder: readonly SignalPoint[]) => {
    const n = (lv: ClaimLevel) => ladder.filter((r) => level(r) === lv).length;
    if (n("none") !== c.none || n("signed") !== c.signed || n("source_named") !== c.sourceNamed || n("unknown") !== c.unknown) {
      log.push(`claims ladder mismatch on ${where}`);
    }
    checkShares(`${where} atLeastSigned`, c.atLeastSigned, availabilityOf(ctx, c.ecosystem, "signed"), log);
    checkShares(`${where} sourceNamedShare`, c.sourceNamedShare, availabilityOf(ctx, c.ecosystem, "source_named"), log);
  };
  for (const c of a.claims) {
    checkTally(`${a.layer} ${c.ecosystem}`, c, rows.rel(c.ecosystem, "source_named").filter((s) => s.isLatest));
  }
  for (const c of a.claimSeries) {
    const anchors = rows.rel(c.ecosystem, "source_named").filter((s) => s.quarterAnchors.includes(c.quarter));
    checkTally(`${a.layer} ${c.quarter} ${c.ecosystem}`, c, anchors);
  }
  for (const sp of a.claimSplit) {
    const all = rows.rel(sp.ecosystem, "source_named");
    const scoped = sp.scope === "latest" ? all.filter((s) => s.isLatest) : all;
    const claimed = scoped.filter((r) => r.details?.claimRead != null);
    const read = claimed.filter((r) => r.details?.claimRead === true);
    const cnt = (pred: (d: NonNullable<SignalPoint["details"]>) => boolean) => read.filter((r) => pred(r.details!)).length;
    const want = {
      claims: claimed.length,
      unread: claimed.length - read.length,
      repositoryAndCommit: cnt((d) => Boolean(d.repository && d.commit)),
      repositoryNoCommit: cnt((d) => Boolean(d.repository && !d.commit)),
      commitNoRepository: cnt((d) => Boolean(!d.repository && d.commit)),
      noSource: cnt((d) => !d.repository && !d.commit),
      commitNoWorkflow: cnt((d) => Boolean(d.commit && !d.workflow)),
      signedNoSource: scoped.filter((r) => level(r) === "signed").length,
    };
    for (const [k, v] of Object.entries(want)) {
      if (sp[k as keyof typeof want] !== v) log.push(`claimSplit mismatch on ${a.layer} ${sp.ecosystem} ${sp.scope}: ${k}`);
    }
  }
}

/** Trust downgrades, inactivity, and token lockout: the package-level sections. */
export function checkPackageSections({ a, rows, meta, activitySince, log }: SectionContext): void {
  const present = presentIn(rows);
  const lockoutRows = (e: string) => rows.pkgOf(e as EcosystemId, "token_lockout").filter((s) => s.availability === "observable");
  expectKeys(
    `trustDowngrades ${a.layer}`,
    a.trustDowngrades.map((dg) => dg.ecosystem),
    present.filter((e) => meta(e)?.trustHistory.scope != null && rows.pkgOf(e, "trust_downgrade").length > 0),
    log,
  );
  expectKeys(`activity ${a.layer}`, a.activity.map((act) => act.ecosystem), present, log);
  expectKeys(`tokenLockout ${a.layer}`, a.tokenLockout.map((lo) => lo.ecosystem), present.filter((e) => lockoutRows(e).length > 0), log);

  for (const dg of a.trustDowngrades) {
    const where = `trustDowngrades ${a.layer} ${dg.ecosystem}`;
    const dgRows = rows.pkgOf(dg.ecosystem, "trust_downgrade");
    const prior = dgRows.filter((r) => r.details?.priorLevel && r.details.priorLevel !== "none").length;
    if (!sameCounts(valueCounts(dgRows), dg) || prior !== dg.withPriorEvidence) log.push(`${where}: counts mismatch`);
    if (dg.scope !== meta(dg.ecosystem)?.trustHistory.scope) log.push(`${where}: scope ${dg.scope}`);
    const latestLevels: Record<string, number> = {};
    for (const l of TRUST_LEVELS) {
      const k = dgRows.filter((r) => r.details?.latestLevel === l).length;
      if (k > 0) latestLevels[l] = k;
    }
    const transitions: Record<string, number> = {};
    for (const r of dgRows.filter((x) => x.value === "true")) {
      const key = `${r.details?.priorLevel} → ${r.details?.latestLevel}`;
      transitions[key] = (transitions[key] ?? 0) + 1;
    }
    const sameMap = (x: Record<string, number>, y: Record<string, number>) =>
      Object.keys(x).length === Object.keys(y).length && Object.entries(x).every(([k, v]) => y[k] === v);
    if (!sameMap(latestLevels, dg.latestLevels as Record<string, number>)) log.push(`${where}: latestLevels mismatch`);
    if (!sameMap(transitions, dg.transitions)) log.push(`${where}: transitions mismatch`);
    checkShares(where, dg, undefined, log);
  }
  for (const act of a.activity) {
    const where = `activity ${a.layer} ${act.ecosystem}`;
    if (!sameCounts(valueCounts(rows.pkgOf(act.ecosystem, "inactive_36m")), act)) log.push(`${where}: counts mismatch`);
    if (act.since !== activitySince) log.push(`${where}: since ${act.since}, window starts ${activitySince}`);
    checkShares(where, act, undefined, log);
  }
  for (const lo of a.tokenLockout) {
    const where = `tokenLockout ${a.layer} ${lo.ecosystem}`;
    if (!sameCounts(valueCounts(lockoutRows(lo.ecosystem)), lo)) log.push(`${where}: counts mismatch`);
    checkShares(where, lo, "observable", log);
  }
}

/** Per mechanism: all latest releases, and those published on or after the launch date (all, without one). */
export function checkEligible(ctx: SectionContext): void {
  const { a, rows, log } = ctx;
  const launchOf = (e: string, mechanism: string) => ctx.meta(e)?.launches.find((l) => l.mechanism === mechanism);
  expectKeys(
    `eligible ${a.layer}`,
    a.eligible.map((c) => `${c.ecosystem}/${c.mechanism}`),
    presentIn(rows).flatMap((e) => (ctx.meta(e)?.launches ?? []).map((l) => `${e}/${l.mechanism}`)),
    log,
  );
  for (const cell of a.eligible) {
    const where = `eligible ${a.layer} ${cell.ecosystem}/${cell.mechanism}`;
    const launch = launchOf(cell.ecosystem, cell.mechanism);
    if (launch && (cell.launch !== launch.date || cell.note !== launch.note)) log.push(`${where}: launch differs from the plug-in's`);
    const signal = LAUNCH_SIGNAL[cell.mechanism];
    const all =
      signal === "token_lockout"
        ? rows.pkgOf(cell.ecosystem, signal).filter((s) => s.availability === "observable")
        : rows.rel(cell.ecosystem, signal).filter((s) => s.isLatest);
    const since = cell.launch ? Date.parse(`${cell.launch}T00:00:00Z`) : null;
    const eligible = since === null ? all : all.filter((s) => s.publishedAt !== null && Date.parse(s.publishedAt) >= since);
    const availability = signal === "token_lockout" ? "observable" : availabilityOf(ctx, cell.ecosystem, signal);
    for (const [name, got, want] of [
      ["all", cell.all, all],
      ["eligible", cell.eligible, eligible],
    ] as const) {
      if (!sameCounts(valueCounts(want), got)) log.push(`${where}: ${name} counts differ from signals`);
      checkShares(`${where} ${name}`, got, availability, log);
    }
    if (cell.lowerBound !== all.some((s) => s.value === "unknown")) log.push(`${where}: lowerBound mismatch`);
  }
}
