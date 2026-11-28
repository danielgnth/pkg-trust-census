/**
 * Aggregate stage: the ecosystem × signal adoption matrix (latest versions), the quarterly
 * adoption series (anchor versions), and per-ecosystem coverage.
 *
 * `matrix` and `series` cover every stored signal and the two derived from them at this stage
 * (`sigstore_attestation`, `pgp_signature`; src/stages/derived.ts), so the report can read what it
 * needs; which of them are reported as cross-ecosystem adoption is `MATRIX_SIGNALS`. Stored rows are
 * never changed. There is no aggregate
 * score: no weighting across ecosystems is defensible, so the report shows the threat coverage
 * matrix instead (src/facts/coverage.ts).
 *
 * Denominators are packages, not versions: each package contributes exactly one version
 * to a matrix cell (its latest) and at most one to a quarter (its anchor). `pct` divides
 * by every package in the cell, so `unknown` counts against adoption — a conservative
 * lower bound. `pctKnown` excludes unknowns and is reported alongside, never instead.
 */

import { and, eq, isNotNull } from "drizzle-orm";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { CLAIM_SIGNALS, DERIVED_SIGNALS, ECOSYSTEMS, SIGNALS, WITHDRAWAL_KINDS, type Availability, type EcosystemId, type ReportSignalId, type SampleLayer, type SignalId, type SignalValue, type WithdrawalKind } from "../types.ts";
import { claimLevel, deriveValue, reportAvailability, type ClaimLevel, type StoredClaim, type StoredValue } from "./derived.ts";
import { LAUNCH_MECHANISMS, launchOf, type LaunchMechanism } from "../facts/launches.ts";
import { snapshotAsOf, type Db } from "../db/open.ts";
import { advisories, advisoryMatches, packageVersions, packageWithdrawals, packages, sampleMembers, signalAvailability, versionSignals } from "../db/schema.ts";
import { dataDir } from "../http/cache.ts";
import { quarterBoundaries, withdrawalWindowStart } from "../extract/quarters.ts";
import { aliasGroups, databaseOf } from "../advisories/osv.ts";
import { layerMembers } from "./rank.ts";
import { TRUST_HISTORY, TRUST_LEVELS, isDowngrade, type TrustLevel } from "../extract/trust.ts";

export interface Counts {
  n: number;
  t: number;
  f: number;
  u: number;
  /** true / n — unknowns count against adoption. */
  pct: number | null;
  /** true / (true + false) — unknowns excluded. */
  pctKnown: number | null;
  /** 95% Wilson interval around `pct`; null when n = 0. */
  lo: number | null;
  hi: number | null;
}

export interface MatrixCell extends Counts {
  ecosystem: EcosystemId;
  signal: ReportSignalId;
  availability: Availability;
  mandatory: boolean;
}

export interface SeriesPoint extends Counts {
  quarter: string;
  ecosystem: EcosystemId;
  signal: ReportSignalId;
}

export interface Coverage {
  ecosystem: EcosystemId;
  rankFrame: string;
  sampled: number;
  /** Sampled, but the registry serves nothing installable under the name: left out of every count. */
  notPackages: number;
  fetched: number;
  fetchErrors: number;
  extracted: number;
  extractErrors: number;
}

export interface Aggregate {
  snapshotId: string;
  /** The sample this aggregate describes; every number below counts its packages only. */
  layer: SampleLayer;
  asOf: string;
  generatedAt: string;
  quarters: string[];
  coverage: Coverage[];
  matrix: MatrixCell[];
  series: SeriesPoint[];
  /** Start of the window withdrawn versions are counted in (`withdrawalWindowStart`). */
  withdrawalWindowStart: string;
  withdrawals: WithdrawalCell[];
  advisories: AdvisorySummary;
  trustDowngrades: TrustDowngradeCell[];
  attestations: AttestationDetail[];
  /** Signed claim strength of the latest release (none < signed < source named), per ecosystem with a signing mechanism. */
  claims: ClaimCell[];
  /** The same per quarter anchor. */
  claimSeries: ClaimPoint[];
  /** What the readable Sigstore / SLSA claims name: repository, commit and workflow apart. */
  claimSplit: ClaimSplit[];
  /** Adoption over all sampled packages and over packages whose latest release postdates the mechanism's launch. */
  eligible: EligibleCell[];
  /** Packages with no release in the 36 months before the snapshot. */
  activity: ActivityCell[];
  /** Token lockout (crates.io `trustpub_only`), current setting, where the registry shows it. */
  tokenLockout: Array<Counts & { ecosystem: EcosystemId }>;
}

export interface ClaimTally {
  ecosystem: EcosystemId;
  /** Releases by level; they sum to `atLeastSigned.n`. */
  none: number;
  signed: number;
  sourceNamed: number;
  unknown: number;
  /** Signed or source named, as true / false / unknown. */
  atLeastSigned: Counts;
  /** Source named, as true / false / unknown. */
  sourceNamedShare: Counts;
}
export type ClaimCell = ClaimTally;
export interface ClaimPoint extends ClaimTally {
  quarter: string;
}

/**
 * Readable signed claims (Sigstore certificates, npm SLSA statements) and what they name, so the
 * paper can check whether two levels (signed, source named) are enough: a repository without a
 * commit, or a commit without a workflow, would need a level of its own.
 */
export interface ClaimSplit {
  ecosystem: EcosystemId;
  /** `latest`: latest releases; `stored`: every stored release (latest and quarter anchors), once each. */
  scope: "latest" | "stored";
  /** Releases with a Sigstore or SLSA claim. */
  claims: number;
  /** Of those, claims that could not be read. */
  unread: number;
  repositoryAndCommit: number;
  repositoryNoCommit: number;
  commitNoRepository: number;
  /** Neither repository nor commit: signed, names no source. */
  noSource: number;
  /** Names a commit but no workflow. */
  commitNoWorkflow: number;
  /** Releases at the `signed` level of any kind (PGP included): a signature whose content names no source. */
  signedNoSource: number;
}

export interface EligibleCell {
  ecosystem: EcosystemId;
  mechanism: LaunchMechanism;
  /** YYYY-MM-DD, or null when every release is eligible. */
  launch: string | null;
  all: Counts;
  /** Packages whose latest release was published on or after the launch. */
  eligible: Counts;
  /** Inferred lower bound (unknowns present). */
  lowerBound: boolean;
}

export interface ActivityCell extends Counts {
  ecosystem: EcosystemId;
  /** The cut-off: 36 months before the snapshot. */
  since: string;
}

/**
 * The Sigstore attestations of the latest releases, by what they carry: an SLSA provenance predicate
 * or another (PyPI's publish predicate, a bare message signature), and whether the attestation names
 * the source commit (the certificate's source repository digest, or npm's SLSA statement). Read from
 * the stored SLSA provenance and source-link signals of the attested releases.
 */
export interface AttestationDetail {
  ecosystem: EcosystemId;
  /** Latest releases with a Sigstore attestation. */
  attested: number;
  slsa: number;
  otherPredicate: number;
  /** Predicate not known (the attestation's details were not readable). */
  predicateUnknown: number;
  withCommit: number;
  withoutCommit: number;
  commitUnknown: number;
}

/**
 * Latest releases with weaker trust evidence than an earlier-published release, by pnpm's
 * no-downgrade rule (src/extract/trust.ts). Only where the cache holds every release's evidence.
 */
export interface TrustDowngradeCell extends Counts {
  ecosystem: EcosystemId;
  /** Packages whose history had any trust evidence before the latest release: those that can downgrade. */
  withPriorEvidence: number;
  /** Which releases the history holds: every release, or only the stored ones (a lower bound). */
  scope: "all releases" | "stored releases";
  /** Latest releases per level. */
  latestLevels: Partial<Record<TrustLevel, number>>;
  /** Downgrades by "prior → latest". */
  transitions: Record<string, number>;
}

/**
 * Known advisories (OSV) for the sampled versions. A vulnerability listed by several databases
 * counts once (its alias group), and counts as known from its group's first publication.
 * Packages OSV was not asked about are left out of every denominator.
 */
export interface AdvisorySummary {
  /** When OSV was queried: the earliest and latest query of the snapshot. */
  queriedFrom: string | null;
  queriedTo: string | null;
  exposure: AdvisoryExposure[];
  series: AdvisoryPoint[];
  withdrawn: WithdrawnMalicious[];
  databases: DatabaseLag[];
  malicious: MaliciousRelease[];
}

export interface AdvisoryExposure {
  ecosystem: EcosystemId;
  /** Packages whose latest version OSV was asked about: the denominator. */
  checked: number;
  /** Latest versions with at least one advisory published by the snapshot. */
  affected: number;
  /** Of those, latest versions with a malicious-package report. */
  malicious: number;
  /** Distinct vulnerabilities (alias groups) affecting them. */
  vulnerabilities: number;
}

export interface AdvisoryPoint {
  quarter: string;
  ecosystem: EcosystemId;
  /** Packages with an anchor this quarter that OSV was asked about. */
  n: number;
  /** Anchors with an advisory published by the quarter's end: known when a default install chose them. */
  knownThen: number;
  /** Anchors with an advisory published by the snapshot. */
  knownNow: number;
}

export interface WithdrawnMalicious {
  ecosystem: EcosystemId;
  kind: WithdrawalKind;
  /** Withdrawn versions of packages OSV was asked about. */
  withdrawn: number;
  /** Of those, versions with a malicious-package report. */
  malicious: number;
}

export interface DatabaseLag {
  ecosystem: EcosystemId;
  /** OSV id prefix: GHSA, PYSEC, RUSTSEC, GO, MAL, … */
  database: string;
  /** Vulnerabilities affecting sampled versions that this database lists. */
  vulnerabilities: number;
  /** Of those, the ones it published first (a tie counts for each database in it). */
  first: number;
  /** Median days behind the first publication, over the ones it did not publish first. */
  medianLagDays: number | null;
}

export interface MaliciousRelease {
  ecosystem: EcosystemId;
  package: string;
  version: string;
  /** The alias group's name (its first-published record) and every record in it. */
  advisory: string;
  ids: string[];
  releasedAt: string | null;
  /** First publication of the report. */
  reportedAt: string | null;
  /** Hours from release to report. */
  hours: number | null;
  /** How the registry withdrew the version, if it did. */
  withdrawn: WithdrawalKind[];
}

/**
 * How often one withdrawal mechanism was used, per ecosystem: packages that withdrew at
 * least one version in the window, and the version share where the registry dates them.
 */
export interface WithdrawalCell {
  ecosystem: EcosystemId;
  kind: WithdrawalKind;
  /** Packages with a row for this kind: the denominator. */
  packages: number;
  packagesWithdrawing: number;
  withdrawnVersions: number;
  /** Null where the registry dates too few versions to count the window (Go). */
  versionsInWindow: number | null;
}

/** The top layer's report is the snapshot's folder; another layer's is a folder inside it. */
export function outDir(snapshotId: string, layer: SampleLayer = "top"): string {
  const root = join(dataDir(), "out", snapshotId);
  return layer === "top" ? root : join(root, layer);
}

export function aggregatePath(snapshotId: string, layer: SampleLayer = "top"): string {
  return join(outDir(snapshotId, layer), "aggregate.json");
}

export function computeAggregate(db: Db, snapshotId: string, layer: SampleLayer = "top"): Aggregate {
  const asOf = snapshotAsOf(db, snapshotId);
  const members = layerMembers(db, snapshotId, layer);

  const availability = new Map(
    db.select().from(signalAvailability).all().map((r) => [`${r.ecosystem}/${r.signalId}`, r]),
  );

  const rows = db
    .select({
      ecosystem: versionSignals.ecosystem,
      packageName: versionSignals.packageName,
      version: versionSignals.version,
      signal: versionSignals.signalId,
      value: versionSignals.value,
      evidence: versionSignals.evidence,
      isLatest: packageVersions.isLatest,
      quarterAnchor: packageVersions.quarterAnchor,
    })
    .from(versionSignals)
    .innerJoin(
      packageVersions,
      and(
        eq(versionSignals.snapshotId, packageVersions.snapshotId),
        eq(versionSignals.ecosystem, packageVersions.ecosystem),
        eq(versionSignals.packageName, packageVersions.packageName),
        eq(versionSignals.version, packageVersions.version),
      ),
    )
    .where(eq(versionSignals.snapshotId, snapshotId))
    .all()
    .filter((r) => members.has(`${r.ecosystem}/${r.packageName}`));

  const versionRows = db
    .select()
    .from(packageVersions)
    .where(eq(packageVersions.snapshotId, snapshotId))
    .all()
    .filter((v) => members.has(`${v.ecosystem}/${v.packageName}`));
  const versionOf = new Map(versionRows.map((v) => [`${v.ecosystem}/${v.packageName}@${v.version}`, v]));

  // One entry per release: its stored signals, from which the derived ones are read.
  const releases = new Map<string, Release>();
  for (const r of rows) {
    const key = `${r.ecosystem}/${r.packageName}@${r.version}`;
    const v = versionOf.get(key);
    const rel = releases.get(key) ?? {
      ecosystem: r.ecosystem as EcosystemId,
      packageName: r.packageName,
      isLatest: r.isLatest,
      quarterAnchor: r.quarterAnchor,
      publishedAt: v?.publishedAt ?? null,
      claim: { read: v?.claimRead ?? null, repository: v?.claimRepository ?? null, commit: v?.claimCommit ?? null, workflow: v?.claimWorkflow ?? null },
      stored: {},
    };
    rel.stored[r.signal as SignalId] = { value: r.value as SignalValue, evidence: r.evidence };
    releases.set(key, rel);
  }

  const latestBuckets = new Map<string, string[]>();
  const quarterBuckets = new Map<string, string[]>();
  for (const rel of releases.values()) {
    const values: Array<[ReportSignalId, string]> = [
      ...Object.entries(rel.stored).map(([signal, v]): [ReportSignalId, string] => [signal as SignalId, v!.value]),
      ...DERIVED_SIGNALS.map((signal): [ReportSignalId, string] => [signal, deriveValue(signal, rel.ecosystem, rel.stored)]),
      ...claimValues(claimLevel(rel.ecosystem, rel.stored, rel.claim)),
    ];
    for (const [signal, value] of values) {
      if (rel.isLatest) push(latestBuckets, `${rel.ecosystem}/${signal}`, value);
      for (const q of rel.quarterAnchor?.split(",") ?? []) push(quarterBuckets, `${q}/${rel.ecosystem}/${signal}`, value);
    }
  }

  const present = ECOSYSTEMS.filter((e) => rows.some((r) => r.ecosystem === e));
  const quarters = quarterBoundaries(asOf).map((q) => q.label);

  const matrix: MatrixCell[] = [];
  for (const ecosystem of present) {
    for (const signal of SIGNALS) {
      const av = availability.get(`${ecosystem}/${signal}`);
      if (!av) throw new Error(`no signal_availability row for ${ecosystem}/${signal} — run \`extract\` to seed facts`);
      matrix.push({
        ecosystem,
        signal,
        availability: av.availability as Availability,
        mandatory: av.mandatory,
        ...count(latestBuckets.get(`${ecosystem}/${signal}`) ?? []),
      });
    }
    for (const signal of [...DERIVED_SIGNALS, ...CLAIM_SIGNALS]) {
      const av = reportAvailability(ecosystem, signal);
      matrix.push({ ecosystem, signal, availability: av.availability, mandatory: av.mandatory, ...count(latestBuckets.get(`${ecosystem}/${signal}`) ?? []) });
    }
  }

  const series: SeriesPoint[] = [];
  for (const quarter of quarters) {
    for (const ecosystem of present) {
      for (const signal of [...SIGNALS, ...DERIVED_SIGNALS, ...CLAIM_SIGNALS]) {
        const values = quarterBuckets.get(`${quarter}/${ecosystem}/${signal}`);
        if (values) series.push({ quarter, ecosystem, signal, ...count(values) });
      }
    }
  }

  return {
    snapshotId,
    layer,
    asOf: asOf.toISOString(),
    generatedAt: new Date().toISOString(),
    quarters,
    coverage: coverage(db, snapshotId, layer),
    matrix,
    series,
    withdrawalWindowStart: withdrawalWindowStart(asOf).toISOString(),
    withdrawals: withdrawals(db, snapshotId, members),
    advisories: advisorySummary(db, snapshotId, asOf, members),
    trustDowngrades: trustDowngrades(db, snapshotId, members),
    attestations: attestationDetails(present, [...releases.values()].filter((r) => r.isLatest)),
    ...claimAggregates(present, quarters, [...releases.values()]),
    eligible: eligibleCells(present, [...releases.values()].filter((r) => r.isLatest), lockouts(db, snapshotId, members)),
    activity: activityCells(present, [...releases.values()], asOf),
    tokenLockout: tokenLockoutCells(lockouts(db, snapshotId, members)),
  };
}

/** The claim ladder as the two claim signals; no mechanism reads `false`, as stored no-mechanism rows do. */
function claimValues(level: ClaimLevel | null): Array<[ReportSignalId, string]> {
  if (level == null) return [["signed_claim", "false"], ["source_named", "false"]];
  if (level === "unknown") return [["signed_claim", "unknown"], ["source_named", "unknown"]];
  return [["signed_claim", String(level !== "none")], ["source_named", String(level === "source_named")]];
}

interface Release {
  ecosystem: EcosystemId;
  packageName: string;
  isLatest: boolean;
  quarterAnchor: string | null;
  publishedAt: string | null;
  claim: StoredClaim;
  stored: Partial<Record<SignalId, StoredValue>>;
}

function claimTally(ecosystem: EcosystemId, levels: ClaimLevel[]): ClaimTally {
  const n = (l: ClaimLevel) => levels.filter((x) => x === l).length;
  return {
    ecosystem,
    none: n("none"),
    signed: n("signed"),
    sourceNamed: n("source_named"),
    unknown: n("unknown"),
    atLeastSigned: count(levels.map((l) => (l === "unknown" ? "unknown" : String(l !== "none")))),
    sourceNamedShare: count(levels.map((l) => (l === "unknown" ? "unknown" : String(l === "source_named")))),
  };
}

function claimAggregates(present: EcosystemId[], quarters: string[], releases: Release[]): Pick<Aggregate, "claims" | "claimSeries" | "claimSplit"> {
  const level = (r: Release) => claimLevel(r.ecosystem, r.stored, r.claim);
  const signing = present.filter((e) => releases.some((r) => r.ecosystem === e && level(r) != null));
  const claims = signing.map((e) => claimTally(e, releases.filter((r) => r.ecosystem === e && r.isLatest).map((r) => level(r)!)));
  const claimSeries = quarters.flatMap((quarter) =>
    signing.flatMap((e) => {
      const anchors = releases.filter((r) => r.ecosystem === e && r.quarterAnchor?.split(",").includes(quarter));
      return anchors.length ? [{ quarter, ...claimTally(e, anchors.map((r) => level(r)!)) }] : [];
    }),
  );
  const split = (e: EcosystemId, scope: ClaimSplit["scope"], rs: Release[]): ClaimSplit => {
    const claimed = rs.filter((r) => r.claim.read != null);
    const read = claimed.filter((r) => r.claim.read);
    const c = (f: (x: StoredClaim) => boolean) => read.filter((r) => f(r.claim)).length;
    return {
      ecosystem: e,
      scope,
      claims: claimed.length,
      unread: claimed.length - read.length,
      repositoryAndCommit: c((x) => Boolean(x.repository && x.commit)),
      repositoryNoCommit: c((x) => Boolean(x.repository && !x.commit)),
      commitNoRepository: c((x) => Boolean(!x.repository && x.commit)),
      noSource: c((x) => !x.repository && !x.commit),
      commitNoWorkflow: c((x) => Boolean(x.commit && !x.workflow)),
      signedNoSource: rs.filter((r) => level(r) === "signed").length,
    };
  };
  const claimSplit = signing.flatMap((e) => {
    const mine = releases.filter((r) => r.ecosystem === e);
    return [split(e, "latest", mine.filter((r) => r.isLatest)), split(e, "stored", mine)];
  });
  return { claims, claimSeries, claimSplit };
}

/** "{ecosystem}/{package}" → `packages.token_lockout`, for packages where the registry shows it. */
function lockouts(db: Db, snapshotId: string, members: Set<string>): Map<string, string> {
  return new Map(
    db
      .select({ ecosystem: packages.ecosystem, name: packages.packageName, v: packages.tokenLockout })
      .from(packages)
      .where(and(eq(packages.snapshotId, snapshotId), isNotNull(packages.tokenLockout)))
      .all()
      .filter((r) => members.has(`${r.ecosystem}/${r.name}`))
      .map((r) => [`${r.ecosystem}/${r.name}`, r.v!]),
  );
}

function tokenLockoutCells(byPackage: Map<string, string>): Aggregate["tokenLockout"] {
  return ECOSYSTEMS.flatMap((ecosystem) => {
    const values = [...byPackage].filter(([k]) => k.startsWith(`${ecosystem}/`)).map(([, v]) => v);
    return values.length ? [{ ecosystem, ...count(values) }] : [];
  });
}

/**
 * Each per-package mechanism over all latest releases and over those published on or after its
 * launch in the ecosystem (src/facts/launches.ts). Mechanisms without a launch row in an ecosystem
 * are not available there and get no cell.
 */
function eligibleCells(present: EcosystemId[], latest: Release[], lockout: Map<string, string>): EligibleCell[] {
  const valueOf = (m: LaunchMechanism, r: Release): string | undefined => {
    if (m === "trusted_publishing") return r.stored.identity_publish?.value;
    if (m === "token_lockout") return lockout.get(`${r.ecosystem}/${r.packageName}`);
    const l = claimLevel(r.ecosystem, r.stored, r.claim);
    if (l == null) return undefined;
    if (l === "unknown") return "unknown";
    return String(m === "signed_claim" ? l !== "none" : l === "source_named");
  };
  return present.flatMap((ecosystem) =>
    LAUNCH_MECHANISMS.flatMap((mechanism) => {
      const launch = launchOf(ecosystem, mechanism);
      if (!launch) return [];
      const mine = latest.filter((r) => r.ecosystem === ecosystem).map((r) => ({ r, v: valueOf(mechanism, r) })).filter((x) => x.v != null);
      const since = launch.date ? Date.parse(`${launch.date}T00:00:00Z`) : Number.NEGATIVE_INFINITY;
      const eligible = mine.filter(({ r }) => r.publishedAt != null && Date.parse(r.publishedAt) >= since);
      return [{
        ecosystem,
        mechanism,
        launch: launch.date,
        all: count(mine.map((x) => x.v!)),
        eligible: count(eligible.map((x) => x.v!)),
        lowerBound: mine.some((x) => x.v === "unknown"),
      }];
    }),
  );
}

/** Packages whose newest stored release (latest or anchor) is older than 36 months before the snapshot; undated: unknown. */
function activityCells(present: EcosystemId[], releases: Release[], asOf: Date): ActivityCell[] {
  const since = new Date(asOf);
  since.setUTCMonth(since.getUTCMonth() - 36);
  return present.map((ecosystem) => {
    const dated = new Map<string, number[]>();
    for (const r of releases.filter((x) => x.ecosystem === ecosystem)) {
      const t = r.publishedAt ? Date.parse(r.publishedAt) : NaN;
      dated.set(r.packageName, [...(dated.get(r.packageName) ?? []), ...(Number.isFinite(t) ? [t] : [])]);
    }
    const values = [...dated.values()].map((ts) => (ts.length ? String(Math.max(...ts) < since.getTime()) : "unknown"));
    return { ecosystem, since: since.toISOString(), ...count(values) };
  });
}

function attestationDetails(present: EcosystemId[], latest: Array<{ ecosystem: EcosystemId; stored: Partial<Record<SignalId, StoredValue>> }>): AttestationDetail[] {
  return present.flatMap((ecosystem) => {
    if (reportAvailability(ecosystem, "sigstore_attestation").availability === "no_mechanism") return [];
    const attested = latest.filter((r) => r.ecosystem === ecosystem && deriveValue("sigstore_attestation", ecosystem, r.stored) === "true");
    const n = (signal: SignalId, value: string) => attested.filter((r) => (r.stored[signal]?.value ?? "unknown") === value).length;
    return [{
      ecosystem,
      attested: attested.length,
      slsa: n("build_provenance", "true"),
      otherPredicate: n("build_provenance", "false"),
      predicateUnknown: n("build_provenance", "unknown"),
      withCommit: n("source_link", "true"),
      withoutCommit: n("source_link", "false"),
      commitUnknown: n("source_link", "unknown"),
    }];
  });
}

/** `t` counts downgrades; `f` latest releases at or above their history; never `unknown`. */
function trustDowngrades(db: Db, snapshotId: string, members: Set<string>): TrustDowngradeCell[] {
  const rows = db
    .select({ ecosystem: packages.ecosystem, name: packages.packageName, latest: packages.trustLatest, prior: packages.trustPrior })
    .from(packages)
    .where(and(eq(packages.snapshotId, snapshotId), isNotNull(packages.trustLatest)))
    .all()
    .filter((r) => members.has(`${r.ecosystem}/${r.name}`));
  return ECOSYSTEMS.filter((e) => rows.some((r) => r.ecosystem === e)).flatMap((ecosystem) => {
    const history = TRUST_HISTORY[ecosystem];
    if (history.scope == null) return [];
    const mine = rows.filter((r) => r.ecosystem === ecosystem).map((r) => ({ latest: r.latest as TrustLevel, prior: r.prior as TrustLevel }));
    const transitions: Record<string, number> = {};
    for (const t of mine.filter(isDowngrade)) transitions[`${t.prior} → ${t.latest}`] = (transitions[`${t.prior} → ${t.latest}`] ?? 0) + 1;
    return [{
      ecosystem,
      withPriorEvidence: mine.filter((r) => r.prior !== "none").length,
      scope: history.scope,
      latestLevels: Object.fromEntries(TRUST_LEVELS.map((l) => [l, mine.filter((r) => r.latest === l).length]).filter(([, n]) => n)),
      transitions,
      ...count(mine.map((r) => String(isDowngrade(r)))),
    }];
  });
}

/** `members`: the layer's "{ecosystem}/{package}" keys; packages outside it are left out of every count. */
export function advisorySummary(db: Db, snapshotId: string, asOf: Date, members: Set<string>): AdvisorySummary {
  const records = db.select().from(advisories).where(eq(advisories.snapshotId, snapshotId)).all();
  const group = aliasGroups(records.map((r) => ({ id: r.advisoryId, aliases: r.aliases, published: r.published, withdrawn: r.withdrawn })));

  /** Per alias group: first publication (ms), whether it reports malware, and its records. */
  const groups = new Map<string, { first: number; malicious: boolean; members: typeof records }>();
  for (const r of records) {
    const g = group.get(r.advisoryId);
    if (!g) continue;
    const entry = groups.get(g) ?? { first: Number.POSITIVE_INFINITY, malicious: false, members: [] };
    if (r.published) entry.first = Math.min(entry.first, Date.parse(r.published));
    entry.malicious ||= r.malicious;
    entry.members.push(r);
    groups.set(g, entry);
  }

  const checkedRows = db
    .select({ ecosystem: packages.ecosystem, name: packages.packageName, at: packages.osvQueriedAt })
    .from(packages)
    .where(and(eq(packages.snapshotId, snapshotId), isNotNull(packages.osvQueriedAt)))
    .all()
    .filter((r) => members.has(`${r.ecosystem}/${r.name}`));
  const checked = new Set(checkedRows.map((r) => `${r.ecosystem}/${r.name}`));
  const queried = checkedRows.map((r) => r.at!).sort();

  /** "{ecosystem}/{package}@{version}" → alias groups OSV lists for it. */
  const groupsOf = new Map<string, Set<string>>();
  const matchRows = db.select().from(advisoryMatches).where(eq(advisoryMatches.snapshotId, snapshotId)).all();
  for (const m of matchRows) {
    const g = group.get(m.advisoryId);
    if (!g) continue;
    const key = `${m.ecosystem}/${m.packageName}@${m.version}`;
    groupsOf.set(key, (groupsOf.get(key) ?? new Set()).add(g));
  }
  const known = (key: string, by: number) => [...(groupsOf.get(key) ?? [])].filter((g) => groups.get(g)!.first <= by);

  const versions = db
    .select({ ecosystem: packageVersions.ecosystem, name: packageVersions.packageName, version: packageVersions.version, isLatest: packageVersions.isLatest, quarterAnchor: packageVersions.quarterAnchor })
    .from(packageVersions)
    .where(eq(packageVersions.snapshotId, snapshotId))
    .all()
    .filter((v) => checked.has(`${v.ecosystem}/${v.name}`));
  const present = ECOSYSTEMS.filter((e) => versions.some((v) => v.ecosystem === e));
  const now = asOf.getTime();

  const exposure: AdvisoryExposure[] = present.map((ecosystem) => {
    const latest = versions.filter((v) => v.ecosystem === ecosystem && v.isLatest).map((v) => known(`${ecosystem}/${v.name}@${v.version}`, now));
    return {
      ecosystem,
      checked: latest.length,
      affected: latest.filter((gs) => gs.length > 0).length,
      malicious: latest.filter((gs) => gs.some((g) => groups.get(g)!.malicious)).length,
      vulnerabilities: new Set(latest.flat()).size,
    };
  });

  const series: AdvisoryPoint[] = [];
  for (const q of quarterBoundaries(asOf)) {
    for (const ecosystem of present) {
      const anchors = versions.filter((v) => v.ecosystem === ecosystem && v.quarterAnchor?.split(",").includes(q.label)).map((v) => `${ecosystem}/${v.name}@${v.version}`);
      if (anchors.length === 0) continue;
      series.push({
        quarter: q.label,
        ecosystem,
        n: anchors.length,
        knownThen: anchors.filter((k) => known(k, q.at.getTime()).length > 0).length,
        knownNow: anchors.filter((k) => known(k, now).length > 0).length,
      });
    }
  }

  const withdrawnRows = db.select().from(packageWithdrawals).where(eq(packageWithdrawals.snapshotId, snapshotId)).all().filter((w) => checked.has(`${w.ecosystem}/${w.packageName}`));
  const isMalicious = (key: string) => [...(groupsOf.get(key) ?? [])].some((g) => groups.get(g)!.malicious);
  const withdrawnCells = new Map<string, WithdrawnMalicious>();
  /** "{ecosystem}/{package}@{version}" → how it was withdrawn. */
  const withdrawnHow = new Map<string, WithdrawalKind[]>();
  for (const w of withdrawnRows) {
    const cell = withdrawnCells.get(`${w.ecosystem}/${w.kind}`) ?? { ecosystem: w.ecosystem as EcosystemId, kind: w.kind as WithdrawalKind, withdrawn: 0, malicious: 0 };
    for (const v of w.withdrawnVersions ? w.withdrawnVersions.split(",") : []) {
      const key = `${w.ecosystem}/${w.packageName}@${v}`;
      cell.withdrawn++;
      if (isMalicious(key)) cell.malicious++;
      withdrawnHow.set(key, [...(withdrawnHow.get(key) ?? []), w.kind as WithdrawalKind]);
    }
    withdrawnCells.set(`${w.ecosystem}/${w.kind}`, cell);
  }
  const kindOrder = (c: WithdrawnMalicious) => ECOSYSTEMS.indexOf(c.ecosystem) * 10 + WITHDRAWAL_KINDS.indexOf(c.kind);

  const databases: DatabaseLag[] = present.flatMap((ecosystem) => {
    const touched = new Set(matchRows.filter((m) => m.ecosystem === ecosystem && checked.has(`${m.ecosystem}/${m.packageName}`)).flatMap((m) => group.get(m.advisoryId) ?? []));
    const byDb = new Map<string, number[]>();
    for (const g of touched) {
      const { first, members } = groups.get(g)!;
      if (!Number.isFinite(first)) continue;
      const earliest = new Map<string, number>();
      for (const r of members) {
        if (!r.published) continue;
        const name = databaseOf(r.advisoryId);
        earliest.set(name, Math.min(earliest.get(name) ?? Number.POSITIVE_INFINITY, Date.parse(r.published)));
      }
      for (const [name, t] of earliest) byDb.set(name, [...(byDb.get(name) ?? []), (t - first) / 86_400_000]);
    }
    return [...byDb]
      .map(([database, lags]) => ({ ecosystem, database, vulnerabilities: lags.length, first: lags.filter((d) => d === 0).length, medianLagDays: median(lags.filter((d) => d > 0)) }))
      .sort((a, b) => b.vulnerabilities - a.vulnerabilities || a.database.localeCompare(b.database));
  });

  const malicious: MaliciousRelease[] = matchRows
    .filter((m) => checked.has(`${m.ecosystem}/${m.packageName}`) && groups.get(group.get(m.advisoryId) ?? "")?.malicious)
    // One row per version and vulnerability, however many of the group's records matched it.
    .filter((m, i, all) => all.findIndex((o) => o.ecosystem === m.ecosystem && o.packageName === m.packageName && o.version === m.version && group.get(o.advisoryId) === group.get(m.advisoryId)) === i)
    .map((m) => {
      const g = group.get(m.advisoryId)!;
      const { first, members } = groups.get(g)!;
      const reportedAt = Number.isFinite(first) ? new Date(first).toISOString() : null;
      const hours = reportedAt && m.releasedAt ? (first - Date.parse(m.releasedAt)) / 3_600_000 : null;
      return {
        ecosystem: m.ecosystem as EcosystemId,
        package: m.packageName,
        version: m.version,
        advisory: g,
        ids: members.map((r) => r.advisoryId).sort(),
        releasedAt: m.releasedAt,
        reportedAt,
        hours,
        withdrawn: withdrawnHow.get(`${m.ecosystem}/${m.packageName}@${m.version}`) ?? [],
      };
    })
    .sort((a, b) => ECOSYSTEMS.indexOf(a.ecosystem) - ECOSYSTEMS.indexOf(b.ecosystem) || a.package.localeCompare(b.package) || a.version.localeCompare(b.version));

  return {
    queriedFrom: queried[0] ?? null,
    queriedTo: queried.at(-1) ?? null,
    exposure,
    series,
    withdrawn: [...withdrawnCells.values()].sort((a, b) => kindOrder(a) - kindOrder(b)),
    databases,
    malicious,
  };
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function withdrawals(db: Db, snapshotId: string, members: Set<string>): WithdrawalCell[] {
  const rows = db.select().from(packageWithdrawals).where(eq(packageWithdrawals.snapshotId, snapshotId)).all().filter((r) => members.has(`${r.ecosystem}/${r.packageName}`));
  const cells = new Map<string, WithdrawalCell>();
  for (const r of rows) {
    const key = `${r.ecosystem}/${r.kind}`;
    const c = cells.get(key) ?? {
      ecosystem: r.ecosystem as EcosystemId,
      kind: r.kind as WithdrawalKind,
      packages: 0,
      packagesWithdrawing: 0,
      withdrawnVersions: 0,
      versionsInWindow: 0 as number | null,
    };
    c.packages++;
    if (r.withdrawnCount > 0) c.packagesWithdrawing++;
    c.withdrawnVersions += r.withdrawnCount;
    c.versionsInWindow = r.versionsInWindow == null || c.versionsInWindow == null ? null : c.versionsInWindow + r.versionsInWindow;
    cells.set(key, c);
  }
  const order = (c: WithdrawalCell) => ECOSYSTEMS.indexOf(c.ecosystem) * 10 + WITHDRAWAL_KINDS.indexOf(c.kind);
  return [...cells.values()].sort((a, b) => order(a) - order(b));
}

export async function runAggregate(db: Db, snapshotId: string, layer: SampleLayer = "top"): Promise<{ aggregate: Aggregate; path: string }> {
  const aggregate = computeAggregate(db, snapshotId, layer);
  await mkdir(outDir(snapshotId, layer), { recursive: true });
  const path = aggregatePath(snapshotId, layer);
  await Bun.write(path, JSON.stringify(aggregate, null, 2) + "\n");
  return { aggregate, path };
}

function coverage(db: Db, snapshotId: string, layer: SampleLayer): Coverage[] {
  const rows = db
    .select({
      ecosystem: packages.ecosystem,
      rankFrame: sampleMembers.rankFrame,
      packageName: packages.packageName,
      fetchTimestamp: packages.fetchTimestamp,
      fetchError: packages.fetchError,
      extractError: packages.extractError,
      notPackage: packages.notPackage,
      latestVersion: packages.latestVersion,
    })
    .from(packages)
    .innerJoin(
      sampleMembers,
      and(eq(sampleMembers.snapshotId, packages.snapshotId), eq(sampleMembers.ecosystem, packages.ecosystem), eq(sampleMembers.packageName, packages.packageName)),
    )
    .where(and(eq(packages.snapshotId, snapshotId), eq(sampleMembers.layer, layer)))
    .all();

  const extracted = new Set(
    db
      .selectDistinct({ ecosystem: packageVersions.ecosystem, name: packageVersions.packageName })
      .from(packageVersions)
      .where(eq(packageVersions.snapshotId, snapshotId))
      .all()
      .map((r) => `${r.ecosystem}/${r.name}`),
  );

  return ECOSYSTEMS.filter((e) => rows.some((r) => r.ecosystem === e)).map((ecosystem) => {
    const mine = rows.filter((r) => r.ecosystem === ecosystem);
    return {
      ecosystem,
      rankFrame: mine[0]!.rankFrame,
      sampled: mine.length,
      notPackages: mine.filter((r) => r.notPackage).length,
      fetched: mine.filter((r) => r.fetchTimestamp && !r.fetchError).length,
      fetchErrors: mine.filter((r) => r.fetchError).length,
      extracted: mine.filter((r) => !r.notPackage && extracted.has(`${ecosystem}/${r.packageName}`)).length,
      extractErrors: mine.filter((r) => r.extractError).length,
    };
  });
}

function push(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function count(values: string[]): Counts {
  const t = values.filter((v) => v === "true").length;
  const f = values.filter((v) => v === "false").length;
  const u = values.length - t - f;
  const [lo, hi] = wilson(t, values.length) ?? [null, null];
  return {
    n: values.length,
    t,
    f,
    u,
    pct: values.length ? t / values.length : null,
    pctKnown: t + f ? t / (t + f) : null,
    lo,
    hi,
  };
}

/** z for a two-sided 95% interval. */
const Z95 = 1.959964;

/**
 * The Wilson score interval for `k` successes in `n` trials (95% by default). Unlike the
 * normal approximation it stays inside [0, 1] and is not zero-width at 0% or 100%, which
 * matters for rare signals and small per-quarter samples.
 */
export function wilson(k: number, n: number, z = Z95): [number, number] | null {
  if (n === 0) return null;
  const p = k / n;
  const z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  // Exact at the ends, where rounding would otherwise leave 0.9999… for 10 of 10.
  return [k === 0 ? 0 : Math.max(0, centre - half), k === n ? 1 : Math.min(1, centre + half)];
}
