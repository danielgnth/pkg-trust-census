/**
 * Core domain types for the 7-registry trust-signal census.
 * Dependency-free so every layer, test, standalone verifier, and the presentation code
 * in `src-unverified/` can import them.
 */

export const ECOSYSTEMS = [
  "pypi",
  "npm",
  "crates",
  "rubygems",
  "go",
  "maven",
  "packagist",
] as const;
export type EcosystemId = (typeof ECOSYSTEMS)[number];

export const SAMPLE_LAYERS = ["top", "random"] as const;
export type SampleLayer = (typeof SAMPLE_LAYERS)[number];

export const RANK_FRAMES = ["downloads", "dependents", "random"] as const;
export type RankFrame = (typeof RANK_FRAMES)[number];

/** Per-release signals evaluated on each kept version (latest + quarterly anchors). */
export const RELEASE_SIGNALS = [
  "trusted_publishing",
  "signed",
  "source_named",
  "registry_integrity",
  "rubygems_mfa_required",
] as const;
export type ReleaseSignalId = (typeof RELEASE_SIGNALS)[number];

/** Per-package signals evaluated once per sampled package at the snapshot instant. */
export const PACKAGE_SIGNALS = [
  "token_lockout",
  "trust_downgrade",
  "inactive_36m",
] as const;
export type PackageSignalId = (typeof PACKAGE_SIGNALS)[number];

/** Cross-ecosystem census signals shown in the main adoption matrix & quarterly series. */
export const MATRIX_SIGNALS = [
  "trusted_publishing",
  "signed",
  "source_named",
] as const satisfies readonly ReleaseSignalId[];
export type MatrixSignalId = (typeof MATRIX_SIGNALS)[number];

export const ALL_SIGNALS = [...RELEASE_SIGNALS, ...PACKAGE_SIGNALS] as const;
export type SignalId = (typeof ALL_SIGNALS)[number];

/** Three-state signal value: `unknown` is never collapsed into `false`. */
export type SignalValue = "true" | "false" | "unknown";

/**
 * Whether and how an ecosystem exposes a signal:
 * - `observable`: registry exposes presence and absence directly (`false` is a true negative).
 * - `inferred`: positive evidence proves `true`, but absence leaves `unknown` (share is a `>=` lower bound).
 * - `not_exposed`: mechanism exists in the registry, but no public API exposes per-package/per-release state (`value` is `"unknown"`).
 * - `no_mechanism`: registry has no such mechanism (`value` is `"false"`).
 * - `not_applicable`: concept does not apply to this ecosystem's publishing model (e.g. VCS-tag registries for upload auth).
 */
export type Availability =
  | "observable"
  | "inferred"
  | "not_exposed"
  | "no_mechanism"
  | "not_applicable";

/** Signed-claim ladder rungs for ecosystems with artifact signing. */
export const CLAIM_LEVELS = ["none", "signed", "source_named", "unknown"] as const;
export type ClaimLevel = (typeof CLAIM_LEVELS)[number];

/** Combined trust-evidence ladder for `trust_downgrade` (generalising pnpm `no-downgrade`). */
export const TRUST_LEVELS = [
  "none",
  "signed",
  "source_named",
  "trusted_publisher",
  "trusted_publisher_source",
  "staged_publish",
] as const;
export type TrustLevel = (typeof TRUST_LEVELS)[number];

/** Decoded source claim from a Sigstore Fulcio X.509 certificate or npm SLSA provenance statement. */
export interface SourceClaim {
  repository: string | null;
  commit: string | null;
  workflow: string | null;
}

/**
 * Where-provenance: one field coordinate inside one schema-validated cached HTTP response.
 */
export interface FieldTrace {
  /** Canonical endpoint ID in `endpoints.schema.json` (e.g. `"npm.packument"`). */
  endpointId: string;
  /** Exact cache lookup key in `manifest.jsonl` (`"https://..."` or `"HEAD https://..."`). */
  cacheKey: string;
  /** HTTP status code recorded in `manifest.jsonl` (e.g. 200, 404, 410). */
  httpStatus: number;
  /** SHA-256 hex digest of the uncompressed response body. */
  sha256: string;
  /** Deterministic path in the validated payload (e.g. `versions["5.6.1"]._npmUser.trustedPublisher` or `$httpStatus`). */
  field: string;
  /** Observed value at `field` (`null` when absent). */
  value: unknown;
}

/** Structured sub-facts attached to specific signals so downstream stages never parse free-text strings. */
export interface SignalDetails {
  claimLevel?: ClaimLevel;
  hasSignedBundle?: boolean;
  claimRead?: boolean | null;
  repository?: string | null;
  commit?: string | null;
  workflow?: string | null;
  historyScope?: "all_releases" | "stored_releases";
  latestLevel?: TrustLevel;
  priorLevel?: TrustLevel;
  priorVersion?: string | null;
  attestedFiles?: number;
  totalFiles?: number;
}

/**
 * Complete self-contained signal observation carrying Where-, Why-, and How-provenance.
 */
export interface SignalPoint {
  ecosystem: EcosystemId;
  package: string;
  version: string | null;
  scope: "release" | "package";
  isLatest: boolean;
  quarterAnchors: string[];
  publishedAt: string | null;
  signal: SignalId;
  value: SignalValue;
  availability: Availability;
  mandatory?: boolean;
  /** Deterministic rule identifier (`<ecosystem>.<signal>`). */
  ruleId: string;
  details?: SignalDetails;
  /** Complete witness set of endpoint fields inspected to produce `value`. */
  traces: FieldTrace[];
}

export interface SnapshotConfig {
  snapshotId: string;
  /** UTC timestamp instant (`ISO-8601`) pinning all quarter boundaries and activity windows. */
  asOf: string;
  finishedAt?: string;
  seed: string;
  topN: number;
  randomN: number;
  ecosystems: EcosystemId[];
}

export interface Candidate {
  ecosystem: EcosystemId;
  name: string;
  layer: SampleLayer;
  rank: number;
  rankFrame: RankFrame;
  downloadCount: number | null;
  dependentCount: number | null;
}

export interface CacheEntry {
  url: string;
  sha256: string;
  bytes: number;
  httpStatus: number;
  fetchedAt: string;
  ecosystem: EcosystemId;
  package: string;
  path: string;
}

export interface FetchResult {
  url: string;
  status: number;
  body: string;
  fromCache: boolean;
  entry: CacheEntry;
}

export interface ExtractedVersionSummary {
  version: string;
  publishedAt: string | null;
  isLatest: boolean;
  quarterAnchors: string[];
}

export interface ExtractedPackage {
  ecosystem: EcosystemId;
  name: string;
  latestVersion: string | null;
  latestPublishDate: string | null;
  notPackage?: string;
  keptVersions: ExtractedVersionSummary[];
  signals: SignalPoint[];
}

/** One persisted package status record in `packages.jsonl`. */
export interface PackageRecord {
  ecosystem: EcosystemId;
  package: string;
  layers: SampleLayer[];
  topRank: number | null;
  randomRank: number | null;
  topRankFrame: RankFrame | null;
  downloadCount: number | null;
  dependentCount: number | null;
  latestVersion: string | null;
  latestPublishDate: string | null;
  keptVersionCount: number;
  notPackage: string | null;
  fetchError: string | null;
  extractError: string | null;
}

export interface Counts {
  n: number;
  t: number;
  f: number;
  u: number;
  pct: number | null;
  pctKnown: number | null;
  lo: number | null;
  hi: number | null;
}

export interface MatrixCell extends Counts {
  ecosystem: EcosystemId;
  signal: ReleaseSignalId;
  availability: Availability;
  mandatory: boolean;
}

export interface SeriesPoint extends Counts {
  quarter: string;
  ecosystem: EcosystemId;
  signal: ReleaseSignalId;
}

export interface ClaimTally {
  ecosystem: EcosystemId;
  none: number;
  signed: number;
  sourceNamed: number;
  unknown: number;
  atLeastSigned: Counts;
  sourceNamedShare: Counts;
}

export interface ClaimPoint extends ClaimTally {
  quarter: string;
}

export interface ClaimSplit {
  ecosystem: EcosystemId;
  scope: "latest" | "stored";
  claims: number;
  unread: number;
  repositoryAndCommit: number;
  repositoryNoCommit: number;
  commitNoRepository: number;
  noSource: number;
  commitNoWorkflow: number;
  signedNoSource: number;
}

/** Mechanisms with a GA launch date (`RegistryPlugin.launches`), in `eligible` table order. */
export const LAUNCH_MECHANISMS = ["trusted_publishing", "signed_claim", "source_named", "token_lockout"] as const;
export type LaunchMechanism = (typeof LAUNCH_MECHANISMS)[number];

/** A mechanism's GA launch (`RegistryPlugin.launches`); no date: always there (mandatory). */
export interface MechanismLaunch {
  readonly mechanism: LaunchMechanism;
  readonly date: string | null;
  readonly note?: string;
}

export interface EligibleCell {
  ecosystem: EcosystemId;
  mechanism: LaunchMechanism;
  launch: string | null;
  note?: string;
  all: Counts;
  eligible: Counts;
  lowerBound: boolean;
}

export interface ActivityCell extends Counts {
  ecosystem: EcosystemId;
  since: string;
}

export interface TrustDowngradeCell extends Counts {
  ecosystem: EcosystemId;
  withPriorEvidence: number;
  scope: "all releases" | "stored releases";
  latestLevels: Partial<Record<TrustLevel, number>>;
  transitions: Record<string, number>;
}

export interface Coverage {
  ecosystem: EcosystemId;
  rankFrame: RankFrame;
  sampled: number;
  notPackages: number;
  fetched: number;
  fetchErrors: number;
  extracted: number;
  extractErrors: number;
}

export interface LayerAggregate {
  snapshotId: string;
  layer: SampleLayer;
  asOf: string;
  quarters: string[];
  coverage: Coverage[];
  matrix: MatrixCell[];
  series: SeriesPoint[];
  claims: ClaimTally[];
  claimSeries: ClaimPoint[];
  claimSplit: ClaimSplit[];
  trustDowngrades: TrustDowngradeCell[];
  eligible: EligibleCell[];
  activity: ActivityCell[];
  tokenLockout: Array<Counts & { ecosystem: EcosystemId }>;
}

/**
 * Per-host request pacing. Each plug-in and provider declares the policies for the hosts it
 * talks to (`RegistryPlugin.hosts`, covering endpoint, dump, and index hosts; `providers/*` `*_HOSTS`).
 */
export interface HostPolicy {
  /** Requests per second. */
  rps: number;
  /** Max in-flight requests to this host. */
  concurrency: number;
}

/** One local or bulk file downloaded for a random draw (dump, index crawl, BigQuery name list). */
export interface BulkFile {
  url: string;
  sha256: string;
  bytes: number;
  fetchedAt: string;
  path?: string;
}

/** Journal of one seeded random draw (persisted in `data/rankings/<eco>_<id>_random.json`). */
export interface DrawRecord {
  ecosystem: EcosystemId;
  seed: string;
  windowStart: string;
  method: string;
  files: BulkFile[];
  listed: number;
  /** Names checked in draw order, accepted or not. */
  checked: number;
  /** Of those, names that are no package at all (gone, or not a valid name): outside the population. */
  notPackages: number;
  accepted: number;
  rejected: Array<{ name: string; reason: string; latestRelease: string | null; missing?: true }>;
}

/** Per-ecosystem release-signal metadata declared by each `RegistryPlugin`. */
export interface SignalMeta {
  availability: Availability;
  mandatory: boolean;
  /** Registry field or service the signal is read from, for human-readable reports (e.g. `dist.signatures`). */
  evidence?: string;
}

export type TrustHistoryMeta =
  | {
      readonly scope: "all releases" | "stored releases";
      readonly detailScope: "all_releases" | "stored_releases";
    }
  | {
      readonly scope: null;
      readonly why: string;
    };

/** How deps.dev names an ecosystem, and which of our signals its Sigstore attestations compare to. */
export interface DepsdevMapping {
  /** deps.dev system name (`NPM`, `PYPI`, ...), used by both the REST API and BigQuery. */
  readonly system: string;
  /** Our release signal that deps.dev's attestation count is compared against in `registry.md`. */
  readonly attestationSignal: "signed" | "source_named";
  /** Whether per-release disagreements with deps.dev are reported by `verify --depsdev`. */
  readonly compareSigstore: boolean;
}

/**
 * Plug-in metadata copied into `aggregate.json`, so that presentation code outside `src/`
 * (`src-unverified/`) renders any ecosystem from the aggregate alone.
 */
export interface EcosystemMeta {
  id: EcosystemId;
  label: string;
  hasUpload: boolean;
  hasSigning: boolean;
  /** How the top layer is ranked when no package records it. */
  rankFrame: Exclude<RankFrame, "random">;
  signals: Record<ReleaseSignalId, SignalMeta>;
  /** Mechanism launches, so `eligible` can be checked for missing cells. */
  launches: MechanismLaunch[];
  trustHistory: TrustHistoryMeta;
  depsdev: DepsdevMapping | null;
}

/** Whole-registry deps.dev BigQuery row stored in `data/bigquery/<id>/attestations.json`. */
export interface RegistryRow {
  point: string;
  system: string;
  packages: number;
  attested: number;
  verified: number;
  linked: number;
  active: number;
  active_attested: number;
}

export interface QueryStats {
  estimatedBytes: number;
  bytesProcessed: number;
  bytesBilled: number;
  runMs: number;
  ranAt: string;
  jobId: string;
}

export interface StoredQuery<T> {
  key: string;
  sql: string;
  params: Record<string, unknown>;
  depsdevSnapshot: string | null;
  stats: QueryStats;
  rows: T[];
}

/** Which scraped signal each launch mechanism's eligible-release denominator is computed over. */
export const LAUNCH_SIGNAL: Record<LaunchMechanism, ReleaseSignalId | "token_lockout"> = {
  trusted_publishing: "trusted_publishing",
  signed_claim: "signed",
  source_named: "source_named",
  token_lockout: "token_lockout",
};

export interface SnapshotAggregate {
  snapshotId: string;
  asOf: string;
  /** Plug-in metadata for every ecosystem present in the snapshot, in `ECOSYSTEMS` order. */
  ecosystems: EcosystemMeta[];
  layers: Partial<Record<SampleLayer, LayerAggregate>>;
  overlap: Array<{ ecosystem: EcosystemId; top: number; random: number; both: number }>;
}
