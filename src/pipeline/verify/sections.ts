/**
 * Re-summation of each `LayerAggregate` section from the signal rows (`layer.ts`): counts, and
 * shares recomputed from counts (`shares.ts`). Restates `src/pipeline/aggregate/sections/`.
 */

import {
  LAUNCH_SIGNAL,
  RELEASE_SIGNALS,
  type Availability,
  type ClaimLevel,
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
  log: ErrorLog;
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
export function checkPackageSections({ a, rows, log }: SectionContext): void {
  for (const dg of a.trustDowngrades) {
    const dgRows = rows.pkgOf(dg.ecosystem, "trust_downgrade");
    const prior = dgRows.filter((r) => r.details?.priorLevel && r.details.priorLevel !== "none").length;
    if (dgRows.length !== dg.n || valueCounts(dgRows).t !== dg.t || prior !== dg.withPriorEvidence) {
      log.push(`trustDowngrades mismatch on ${a.layer} ${dg.ecosystem}`);
    }
    checkShares(`trustDowngrades ${a.layer} ${dg.ecosystem}`, dg, undefined, log);
  }
  for (const act of a.activity) {
    const c = valueCounts(rows.pkgOf(act.ecosystem, "inactive_36m"));
    if (c.n !== act.n || c.t !== act.t || c.u !== act.u) log.push(`activity mismatch on ${a.layer} ${act.ecosystem}`);
    checkShares(`activity ${a.layer} ${act.ecosystem}`, act, undefined, log);
  }
  for (const lo of a.tokenLockout) {
    const c = valueCounts(rows.pkgOf(lo.ecosystem, "token_lockout").filter((s) => s.availability === "observable"));
    if (c.n !== lo.n || c.t !== lo.t) log.push(`tokenLockout mismatch on ${a.layer} ${lo.ecosystem}`);
  }
}

/** Per mechanism: all latest releases, and those published on or after the launch date (all, without one). */
export function checkEligible(ctx: SectionContext): void {
  const { a, rows, log } = ctx;
  for (const cell of a.eligible) {
    const where = `eligible ${a.layer} ${cell.ecosystem}/${cell.mechanism}`;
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
