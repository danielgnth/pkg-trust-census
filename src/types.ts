/** Core domain types. Kept dependency-free so both pipeline stages and tests can import them. */

import type { TrustHistory } from "./extract/trust.ts";
import type { SourceClaim } from "./extract/fulcio.ts";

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

/**
 * The seven trust dimensions. Two booleans could not represent an ecosystem like Maven
 * (mandatory GPG, ~100%) or Go (mandatory transparency log, ~100%) without scoring them
 * a misleading zero — see docs/registries.md, "Cross-registry findings".
 *
 * Seven rather than the original five because an availability audit found equivalent mechanisms landing in different columns: a registry vouching for a
 * hash is not the publisher signing it, and an SLSA statement is not the same evidence as
 * a commit recorded by the registry. Each pair is now its own signal.
 */
export const SIGNALS = [
  /**
   * Trusted publishing: published through the registry's OIDC trusted publisher, `false` for an
   * account credential. The publishing-credential view is this field read the other way round.
   */
  "identity_publish",
  /** Signed by (or for) the publisher: GPG, or Sigstore from the publisher's CI. */
  "artifact_signature",
  /** The registry itself vouches for the artifact's hash (npm registry signatures, Go sumdb). */
  "registry_integrity",
  /** An SLSA provenance statement: artifact → source commit → builder, signed by the builder. */
  "build_provenance",
  /** Tied to a source commit by a party other than the uploader's machine (CI cert, registry). */
  "source_link",
  /** Inclusion in a public append-only log (Go sumdb, Sigstore Rekor). */
  "transparency_log",
  /** MFA required for the publishing account. */
  "mfa_enforced",
] as const;
export type SignalId = (typeof SIGNALS)[number];

/**
 * Signals derived at aggregate time from the stored ones (src/stages/derived.ts), never stored:
 * one per mechanism, so a Sigstore bundle is counted once whatever its predicate, and Maven's PGP
 * signature apart from its optional Sigstore bundle.
 */
export const DERIVED_SIGNALS = [
  /** Any Sigstore attestation, whatever its predicate type (SLSA provenance, PyPI publish, a bare signature). */
  "sigstore_attestation",
  /** A PGP signature uploaded with the release (Maven Central). */
  "pgp_signature",
] as const;
export type DerivedSignalId = (typeof DERIVED_SIGNALS)[number];

/**
 * The signed-claim ladder (none < signed < source named; src/stages/derived.ts `claimLevel`) as two
 * report signals, so it can be shown like any other: `signed_claim` is "signed or source named",
 * `source_named` the top level alone. Derived at aggregate time from the stored signals and the
 * stored claim columns; never stored.
 */
export const CLAIM_SIGNALS = ["signed_claim", "source_named"] as const;
export type ClaimSignalId = (typeof CLAIM_SIGNALS)[number];

/** Any signal the aggregate reports: stored or derived. */
export type ReportSignalId = SignalId | DerivedSignalId | ClaimSignalId;

/**
 * The census dimensions reported as cross-ecosystem adoption: the matrix, the quarterly series and
 * their charts (docs/methodology.md, Census dimensions): trusted publishing, and the signed claim's
 * two upper levels. The stored signals stay in `signals.csv` with their evidence; registry integrity
 * is reported under entry point (F) of the threat coverage matrix, MFA as registry policy.
 */
export const MATRIX_SIGNALS = ["identity_publish", "signed_claim", "source_named"] as const satisfies readonly ReportSignalId[];
export type MatrixSignalId = (typeof MATRIX_SIGNALS)[number];

/**
 * Three-state per the design decision: `unknown` must stay distinguishable from `false`,
 * so that "nobody adopted it" and "the registry will not tell us" never collapse together.
 */
export type SignalValue = "true" | "false" | "unknown";

/**
 * Whether an ecosystem exposes a signal at all. Recorded once per (ecosystem, signal) in
 * `signal_availability`, and it is what lets the adoption matrix render "n/a — not auditable"
 * as a visibly different cell from "0%".
 */
export type Availability =
  /** Registry reports it per package; a `false` here is a real negative. */
  | "observable"
  /** Derivable only indirectly, e.g. PyPI attestations imply trusted publishing. */
  | "inferred"
  /** The mechanism exists but the public API does not reveal adoption (RubyGems TP). */
  | "not_exposed"
  /** No such mechanism exists in this ecosystem (crates.io attestations, Packagist signing). */
  | "no_mechanism";

/**
 * The samples a snapshot can hold (docs/methodology.md, Sample). `top` answers what the most-used
 * packages do, `random` what a typical active package does. A package drawn into both is
 * measured once and counted in each.
 */
export const SAMPLE_LAYERS = ["top", "random"] as const;
export type SampleLayer = (typeof SAMPLE_LAYERS)[number];

/**
 * How a package entered its sample. Go and Maven publish no download counts anywhere, so their
 * top layer is ranked by dependents; `random` is the seeded draw, whose rank is the draw order.
 */
export const RANK_FRAMES = ["downloads", "dependents", "random"] as const;
export type RankFrame = (typeof RANK_FRAMES)[number];

/** A package selected for the sample, before any signal fetching. */
export interface Candidate {
  ecosystem: EcosystemId;
  /** Registry-canonical name. Maven uses "groupId:artifactId". */
  name: string;
  layer: SampleLayer;
  rank: number;
  rankFrame: RankFrame;
  downloadCount: number | null;
  dependentCount: number | null;
}

/** One entry in the cache integrity manifest. Committed to git; the payloads are not. */
export interface CacheEntry {
  url: string;
  /** sha256 of the *uncompressed* body, so integrity is independent of gzip settings. */
  sha256: string;
  bytes: number;
  httpStatus: number;
  fetchedAt: string;
  ecosystem: EcosystemId;
  package: string;
  /** Repo-relative path of the gzipped payload. */
  path: string;
  /** The body of a POST request; `url` then holds "POST {url} {sha256 of the body}". */
  requestBody?: string;
  /** In a published (redacted) cache: the sha256 of the response as it was fetched. */
  originalSha256?: string;
}

export interface FetchResult {
  url: string;
  status: number;
  body: string;
  fromCache: boolean;
  entry: CacheEntry;
}

export interface ExtractedSignal {
  signal: SignalId;
  value: SignalValue;
  /** The raw observed value, e.g. a provenance URL or a trustpub repository. */
  evidence: string | null;
  /** The rule: endpoint + JSON path the value is read from, the same for every release. */
  signalSource: string;
  /** The cached responses this release's value was read from; empty for policy and no-mechanism rows. */
  responses: ResponseRef[];
}

/** A cached response: its URL, and the sha256 of its body as recorded in the cache manifest. */
export interface ResponseRef {
  url: string;
  sha256: string;
}

export interface ExtractedVersion {
  version: string;
  publishedAt: string | null;
  isLatest: boolean;
  /** e.g. "2024Q1" when this version is the anchor for that quarter, else null. */
  quarterAnchor: string | null;
  signals: ExtractedSignal[];
  /**
   * What the release's signed content names about its source (a Sigstore certificate, npm's SLSA
   * statement): repository, commit and workflow, each kept apart. Undefined where the ecosystem has
   * no signed claim or the release carries none; null where a claim exists but could not be read.
   */
  claim?: SourceClaim | null;
}

/**
 * How a registry lets a version be taken back: PyPI and crates.io yank, npm unpublishes or
 * deprecates (deprecation only warns), Go retracts in a later go.mod.
 */
export const WITHDRAWAL_KINDS = ["yanked", "unpublished", "deprecated", "retracted"] as const;
export type WithdrawalKind = (typeof WITHDRAWAL_KINDS)[number];

export interface Withdrawal {
  kind: WithdrawalKind;
  /** Versions published in the window: the denominator. Null when the registry dates too few. */
  versionsInWindow: number | null;
  /** Withdrawn versions published in the window; all-time where versions are undated (Go). */
  withdrawn: string[];
  /** Release time of each withdrawn version, where the registry dates it. */
  releasedAt?: Record<string, string>;
}

export interface ExtractedPackage {
  ecosystem: EcosystemId;
  name: string;
  latestVersion: string | null;
  latestPublishDate: string | null;
  maintainerCount: number | null;
  maintainerCountSource: string;
  repositoryUrl: string | null;
  fetchError: string | null;
  versions: ExtractedVersion[];
  /** One entry per withdrawal kind the registry exposes; empty where none is visible. */
  withdrawals?: Withdrawal[];
  /**
   * Set when the registry serves nothing installable under the name although it was sampled,
   * e.g. npm's security holding package is all that is left. Such a package is no package
   * (docs/methodology.md, Random sample) and is left out of its layer.
   */
  notPackage?: string;
  /** The latest release's trust evidence against its history (src/extract/trust.ts). */
  trust?: TrustHistory | null;
  /**
   * Token lockout: only trusted publishing may publish (crates.io's per-crate `trustpub_only`).
   * The current setting, not per release. Undefined where the registry does not show it.
   */
  tokenLockout?: SignalValue;
}
