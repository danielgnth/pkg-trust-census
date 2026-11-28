/**
 * Threat coverage: for each ecosystem and each attacker entry point of the paper's Figure 1,
 * which mechanisms address it, and how far.
 *
 * The paper's definition decides what counts: a mechanism addresses an entry point only if it
 * prevents the attack, or lets a client reject the release before it is installed. Detection after
 * the fact does not count: provenance used to investigate afterwards, monitoring, scanning that
 * does not block the upload, advisories. Mechanisms that do not count are still listed with the
 * reason (`excluded`), so the judgement can be checked.
 *
 * Nothing is summed: a cell names mechanisms and a level, and per-package mechanisms carry their
 * measured adoption (filled in by the report). Every mechanism rests on a curated fact that is
 * already sourced (the baseline, governance and Sigstore tables, or a cited registry policy fact in
 * src/facts/index.ts), and the cell's sources are those facts' sources: this file adds judgements
 * about which entry point a fact addresses, never a new claim about a registry. A level no curated
 * fact backs is marked `unsourced`; one the sources do not settle is marked `uncertain`.
 */

import type { Cite } from "../sources/index.ts";
import type { EcosystemId, ReportSignalId } from "../types.ts";
import { BASELINE_PROPERTIES, baselineOf, type BaselineProperty } from "./baseline.ts";
import { POLICY_PROPERTIES, policyOf, type PolicyProperty } from "./policies.ts";
import { sigstoreOf } from "./sigstore.ts";
import { ECOSYSTEM_FACTS } from "./index.ts";

/** The attacker entry points of the paper's Figure 1, in its order. */
export const THREATS = [
  { id: "A", label: "Steal maintainer account or token", short: "Account / token theft", scope: "Covers both a taken-over account and a stolen token. MFA asked only at login does not protect a token already issued, and trusted publishing does not help while tokens still work; only locking tokens out does." },
  { id: "B", label: "Tamper with source on the forge", short: "Source tampering", scope: "A provenance attestation records the source and build but prevents nothing, so it does not count." },
  { id: "C", label: "Poison the CI workflow or its build cache", short: "CI / cache poisoning" },
  { id: "D", label: "Bypass CI and upload directly with a stolen credential", short: "Direct upload, stolen credential" },
  { id: "E", label: "Publish a new malicious package or typosquat", short: "Malicious package / typosquat", scope: "Owned namespaces are enforced; confusable-name checks and scanning that blocks the upload are always on but incomplete (partial); scanning that does not block, and takedowns after a report, do not count." },
  { id: "F", label: "Tamper with a mirror or the registry's served artifacts", short: "Mirror / registry tampering", scope: "A hash protects only if the client gets the expected hash from a source the mirror cannot alter. A mirror that serves both index and artifacts defeats index hashes, and a lockfile written from the same mirror trusts it on first use, so neither counts." },
  { id: "G", label: "Run code through an install hook", short: "Install-hook code" },
  { id: "H", label: "Run code on import or at runtime", short: "Import / runtime code" },
] as const satisfies ReadonlyArray<{ id: string; label: string; short: string; scope?: string }>;
export type ThreatId = (typeof THREATS)[number]["id"];

/**
 * `enforced`: on by default or mandatory, and checked by the default client or the registry.
 * `partial`: always on (by the registry) but incomplete: it covers part of the entry point.
 * `opt-in`: offered, but the maintainer or the consumer has to enable or verify it; the level names who.
 * `none`: no mechanism. `n/a`: the entry point does not exist in this ecosystem.
 */
export const COVERAGE_LEVELS = ["enforced", "partial", "opt-in", "none", "n/a"] as const;
export type CoverageLevel = (typeof COVERAGE_LEVELS)[number];
export type MechanismLevel = Exclude<CoverageLevel, "n/a">;

export const ACTORS = ["maintainer", "consumer"] as const;
export type Actor = (typeof ACTORS)[number];

/** A curated fact for the cell's ecosystem; its sources become the cell's. */
export type FactRef =
  | { baseline: BaselineProperty }
  | { policy: PolicyProperty }
  | { sigstore: true }
  /** One source cited by the ecosystem's registry policy facts (`ECOSYSTEM_FACTS`). */
  | { ecosystemFact: string };

/** What a per-package mechanism's measured adoption is read from: a reported signal, or the package-level token lockout. */
export type MeasuredId = ReportSignalId | "token_lockout";

export interface Mechanism {
  name: string;
  /** A few words for the chart. */
  short: string;
  level: MechanismLevel;
  /** Who has to act for an opt-in mechanism to take effect; empty otherwise. */
  actors: Actor[];
  /** Scope and limits: for whom, since when, what it does not cover. */
  note: string;
  restsOn: FactRef[];
  /** A per-package mechanism: the signal whose adoption the report shows, top and random. */
  measured?: MeasuredId;
  /** Set when the sources do not settle whether the mechanism prevents the attack. */
  uncertain?: string;
}

/** A mechanism that exists but does not count under the definition, and why. */
export interface Excluded {
  name: string;
  why: string;
  restsOn: FactRef[];
  measured?: MeasuredId;
}

export interface CoverageCell {
  ecosystem: EcosystemId;
  threat: ThreatId;
  mechanisms: Mechanism[];
  excluded?: Excluded[];
  /** Only for an entry point that does not exist here; otherwise the level follows from the mechanisms. */
  notApplicable?: true;
  /** Why the cell is `none` or `n/a`, when that is itself a curated fact. */
  basis?: FactRef[];
  note?: string;
  /** Set when no curated fact backs the cell's level; the reason is listed in the report. */
  unsourced?: string;
  /** Set when the sources do not settle the cell's level (beyond its mechanisms' own flags). */
  uncertain?: string;
}

const RANK: Record<MechanismLevel, number> = { none: 0, "opt-in": 1, partial: 2, enforced: 3 };

/** The strongest level among the cell's mechanisms; `none` without any. */
export function cellLevel(c: CoverageCell): CoverageLevel {
  if (c.notApplicable) return "n/a";
  return c.mechanisms.reduce<MechanismLevel>((best, m) => (RANK[m.level] > RANK[best] ? m.level : best), "none");
}

/** For an opt-in cell, everyone who can act on one of its opt-in mechanisms, in `ACTORS` order. */
export function cellActors(c: CoverageCell): Actor[] {
  if (cellLevel(c) !== "opt-in") return [];
  const acting = new Set(c.mechanisms.filter((m) => m.level === "opt-in").flatMap((m) => m.actors));
  return ACTORS.filter((a) => acting.has(a));
}

/** Whether anything in the cell is flagged uncertain. */
export function cellUncertain(c: CoverageCell): boolean {
  return Boolean(c.uncertain) || c.mechanisms.some((m) => m.uncertain);
}

/** "enforced", "partial (registry)", "opt-in (maintainer, consumer)", "none", "n/a". */
export function levelText(level: CoverageLevel | MechanismLevel, actors: readonly Actor[] = []): string {
  if (level === "partial") return "partial (registry)";
  return level === "opt-in" && actors.length ? `opt-in (${actors.join(", ")})` : level;
}

export function resolveFact(ecosystem: EcosystemId, ref: FactRef): { label: string; sources: Cite[] } {
  if ("baseline" in ref) {
    const p = BASELINE_PROPERTIES.find((x) => x.id === ref.baseline)!;
    const f = baselineOf(ecosystem, ref.baseline);
    return { label: `baseline · ${p.label}: ${f.value}`, sources: f.sources };
  }
  if ("policy" in ref) {
    const p = POLICY_PROPERTIES.find((x) => x.id === ref.policy)!;
    const f = policyOf(ecosystem, ref.policy);
    return { label: `policies · ${p.label}: ${f.value}`, sources: f.sources };
  }
  if ("sigstore" in ref) {
    const f = sigstoreOf(ecosystem);
    return { label: `Sigstore: ${f.status}`, sources: [...f.sources, ...f.clients.flatMap((c) => c.sources)] };
  }
  const fact = ECOSYSTEM_FACTS.find((f) => f.ecosystem === ecosystem);
  const sources = fact?.sources.filter((c) => c.source === ref.ecosystemFact) ?? [];
  if (sources.length === 0) throw new Error(`no ${ref.ecosystemFact} citation in the ${ecosystem} registry policy facts`);
  return { label: `registry policy facts · ${ref.ecosystemFact}`, sources };
}

/** Every source a cell rests on, counted or excluded mechanism or basis, deduplicated by source and passage. */
export function cellSources(c: CoverageCell): Cite[] {
  const refs = [...c.mechanisms.flatMap((m) => m.restsOn), ...(c.excluded ?? []).flatMap((x) => x.restsOn), ...(c.basis ?? [])];
  const out = new Map<string, Cite>();
  for (const ref of refs) for (const s of resolveFact(c.ecosystem, ref).sources) out.set(`${s.source}\u0000${s.quote}`, s);
  return [...out.values()];
}

/** `spec` is "enforced", "partial", "none", or "opt-in:" with the actors joined by "+". */
type LevelSpec = "enforced" | "partial" | "none" | `opt-in:${string}`;

const m = (name: string, short: string, spec: LevelSpec, note: string, restsOn: FactRef[], extra: { measured?: MeasuredId; uncertain?: string } = {}): Mechanism => {
  const [level, who] = spec.split(":") as [MechanismLevel, string | undefined];
  const actors = (who?.split("+") ?? []) as Actor[];
  if (level === "opt-in" && (actors.length === 0 || actors.some((a) => !ACTORS.includes(a)))) throw new Error(`opt-in mechanism "${name}" needs actors from ${ACTORS.join(", ")}`);
  return { name, short, level, actors, note, restsOn, ...extra };
};

const x = (name: string, why: string, restsOn: FactRef[], measured?: MeasuredId): Excluded => ({ name, why, restsOn, ...(measured ? { measured } : {}) });

const UPLOAD_REGISTRIES = ["pypi", "npm", "crates", "rubygems", "maven"] as const;

const NO_CI_SOURCE =
  "No curated source covers CI workflow or build-cache poisoning. Trusted publishing and provenance attest the workflow's identity, so a poisoned workflow would publish with valid provenance; hardened, isolated builders are not covered by any curated table.";

const NO_RUNTIME_SOURCE =
  "No curated source covers what dependency code may do once imported or run, and none of the curated tables records a registry or default client that restricts it.";

/** Detection only: the attestation names the commit and workflow, but prevents nothing. */
const attestationRecords = (restsOn: FactRef[], measured?: MeasuredId): Excluded =>
  x("Attestation naming the commit", "records source and build for investigation afterwards; prevents nothing", restsOn, measured);

/** Trusted publishing while account tokens still work. */
const tpAlone = (fact: string): Excluded =>
  x("Trusted publishing", "removes no other credential: account tokens keep working unless locked out", [{ ecosystemFact: fact }], "identity_publish");

const RUBYGEMS_MFA_LEVEL =
  "RubyGems has two MFA levels; at 'UI and gem signin' a push with an API key needs no one-time code, so whether a stolen key can push depends on the owners' level, which is not public.";

/** crates.io's Trusted Publishing Only mode, under (A) and (D). */
const cratesTrustpubOnly = (): Mechanism =>
  m("Trusted Publishing Only mode", "trustpub_only", "opt-in:maintainer", "Per-crate setting since 2026-01: API-token publishing is disabled, only trusted publishing can publish. Measured from the crate's current `trustpub_only`.", [{ policy: "token_lockout" }], {
    measured: "token_lockout",
    uncertain: "The source does not say whether an owner's API token can turn the mode off again, which a stolen token would then do first.",
  });

/** No documented token lockout: trusted publishing alone leaves account tokens working. */
const NO_LOCKOUT: FactRef = { policy: "token_lockout" };

/** `npm audit signatures` checks an installed tree: after install, so it does not count. */
const AUDIT_AFTER_INSTALL = (measured?: MeasuredId): Excluded =>
  x("npm audit signatures", "verifies registry signatures and provenance of a tree already installed, so it detects after install rather than rejecting before", [{ sigstore: true }], measured);

/** Why pinning a published version is not (B): it is immutability, which belongs to (F). */
const PINS_LATER =
  "stops a published version from being changed later (immutability, see F); it does not prevent tampering with the source on the forge before the release, which is then served and pinned like any other";

const BY_CONSTRUCTION = "By construction: the registry serves the repository content at the tagged commit; there is no build step or upload to poison. A workflow that can push tags is (B).";

export const COVERAGE: CoverageCell[] = [
  // (A) Steal maintainer account or token
  {
    ecosystem: "pypi",
    threat: "A",
    mechanisms: [m("2FA for every account", "2FA at login", "partial", "Since 2024-01, asked at web login; an API token, once created, uploads without it.", [{ policy: "mfa_required" }])],
    excluded: [tpAlone("pypiTrustedPublishersLaunch"), x("Project-scoped API tokens", "limit what a stolen token can reach, but it still works; they never expire", [{ baseline: "scoped_expiring_tokens" }])],
    basis: [NO_LOCKOUT],
    note: "No token lockout is documented.",
  },
  {
    ecosystem: "npm",
    threat: "A",
    mechanisms: [
      m("2FA for high-impact maintainers", "2FA high-impact", "partial", "Packages above 1M weekly downloads or 500 dependents, since 2022-11; tokens that bypass 2FA can still publish.", [{ policy: "mfa_required" }]),
      m("Require 2FA and disallow tokens", "disallow tokens", "opt-in:maintainer", "Package setting: a stolen token can no longer publish; npm recommends it once trusted publishing is set up. Not shown in any public response, so not measured.", [{ policy: "token_lockout" }]),
    ],
    excluded: [tpAlone("npmTrustedPublishingGa"), x("Write tokens expire within 90 days", "shortens how long a stolen token works, but it works", [{ baseline: "scoped_expiring_tokens" }])],
  },
  {
    ecosystem: "crates",
    threat: "A",
    mechanisms: [cratesTrustpubOnly()],
    excluded: [tpAlone("cratesUpdate202507"), x("Scoped, expiring tokens", "limit a stolen token; expiry is optional", [{ baseline: "scoped_expiring_tokens" }])],
    basis: [{ policy: "mfa_required" }],
    note: "crates.io has no MFA of its own.",
  },
  {
    ecosystem: "rubygems",
    threat: "A",
    mechanisms: [
      m("MFA for owners of popular gems", "MFA > 180M dl", "partial", "Owners of gems above 180M total downloads, since 2022-08; push and yank need MFA.", [{ policy: "mfa_required" }], { uncertain: RUBYGEMS_MFA_LEVEL }),
      m("Per-gem MFA requirement", "per-gem MFA", "opt-in:maintainer", "Set in the gemspec (metadata.rubygems_mfa_required); from that version on, owners need MFA to push. Measured per release (RubyGems only).", [{ policy: "mfa_required" }], { measured: "mfa_enforced", uncertain: RUBYGEMS_MFA_LEVEL }),
    ],
    excluded: [tpAlone("rubygemsTrustedPublishing"), x("Scoped, expiring API keys", "limit a stolen key; expiry is optional", [{ baseline: "scoped_expiring_tokens" }])],
    basis: [NO_LOCKOUT],
    note: "No token lockout is documented.",
  },
  {
    ecosystem: "go",
    threat: "A",
    mechanisms: [],
    notApplicable: true,
    basis: [{ policy: "mfa_required" }, { baseline: "scoped_expiring_tokens" }],
    note: "There is no registry account or publish credential; the forge account is the target, which is (B).",
  },
  {
    ecosystem: "maven",
    threat: "A",
    mechanisms: [],
    excluded: [
      x("Account MFA", "optional, and asked only at portal login: a deployment token works without it", [{ policy: "mfa_required" }]),
      x("Expiring user tokens", "limit how long a stolen token works; expiry is optional", [{ baseline: "scoped_expiring_tokens" }]),
    ],
    basis: [{ ecosystemFact: "mavenPortalApi" }],
    note: "No trusted publishing: the Portal API takes user tokens only.",
  },
  {
    ecosystem: "packagist",
    threat: "A",
    mechanisms: [],
    notApplicable: true,
    basis: [{ baseline: "scoped_expiring_tokens" }, { policy: "mfa_required" }],
    note: "Nothing is uploaded and no publish token exists: releases are fetched from VCS tags, so the forge account is the target (B). Packagist account MFA is optional.",
  },

  // (B) Tamper with source on the forge
  ...(["pypi", "npm", "rubygems", "maven"] as const).map((ecosystem): CoverageCell => ({
    ecosystem,
    threat: "B",
    mechanisms: [],
    excluded: [attestationRecords([{ sigstore: true }], "source_link")],
  })),
  {
    ecosystem: "crates",
    threat: "B",
    mechanisms: [],
    basis: [{ sigstore: true }],
    note: "Nothing is signed for consumers.",
  },
  {
    ecosystem: "go",
    threat: "B",
    mechanisms: [],
    excluded: [x("Checksum database pins published versions", PINS_LATER, [{ baseline: "immutable_versions" }, { baseline: "client_verifies_signature" }])],
  },
  {
    ecosystem: "packagist",
    threat: "B",
    mechanisms: [],
    excluded: [x("Stable versions keep their commit (since 2026-07)", PINS_LATER, [{ baseline: "immutable_versions" }])],
  },

  // (C) Poison the CI workflow or its build cache
  ...UPLOAD_REGISTRIES.map((ecosystem): CoverageCell => ({ ecosystem, threat: "C", mechanisms: [], unsourced: NO_CI_SOURCE })),
  ...(["go", "packagist"] as const).map((ecosystem): CoverageCell => ({
    ecosystem,
    threat: "C",
    mechanisms: [],
    notApplicable: true,
    basis: [{ baseline: "scoped_expiring_tokens" }, { baseline: "immutable_versions" }],
    note: BY_CONSTRUCTION,
  })),

  // (D) Bypass CI and upload directly with a stolen credential
  {
    ecosystem: "pypi",
    threat: "D",
    mechanisms: [],
    excluded: [tpAlone("pypiTrustedPublishersLaunch"), x("Client checks provenance", "pip and uv verify no attestations", [{ sigstore: true }])],
    basis: [NO_LOCKOUT],
    note: "No token lockout is documented.",
  },
  {
    ecosystem: "npm",
    threat: "D",
    mechanisms: [
      m("Require 2FA and disallow tokens", "disallow tokens", "opt-in:maintainer", "With tokens disallowed, a stolen token cannot publish; trusted publishing keeps working.", [{ policy: "token_lockout" }]),
      m("pnpm trustPolicy: no-downgrade", "pnpm no-downgrade", "opt-in:consumer", "Since pnpm 10.21: refuses, before install, a version with weaker trust evidence than an earlier-published one. Reads packument fields without verifying bundles. The share is releases with provenance, the evidence it compares.", [{ sigstore: true }], { measured: "sigstore_attestation" }),
    ],
    excluded: [tpAlone("npmTrustedPublishingGa"), AUDIT_AFTER_INSTALL("sigstore_attestation")],
  },
  {
    ecosystem: "crates",
    threat: "D",
    mechanisms: [cratesTrustpubOnly()],
    excluded: [tpAlone("cratesUpdate202507"), x("Client checks provenance", "nothing is signed, so Cargo has nothing to check", [{ sigstore: true }])],
  },
  {
    ecosystem: "rubygems",
    threat: "D",
    mechanisms: [
      m("Per-gem MFA requirement", "per-gem MFA", "opt-in:maintainer", "Owners need MFA to push from the version that sets it on.", [{ policy: "mfa_required" }], { measured: "mfa_enforced", uncertain: RUBYGEMS_MFA_LEVEL }),
    ],
    excluded: [tpAlone("rubygemsTrustedPublishing"), x("Client checks provenance", "gem and Bundler only send attestations; none verifies them", [{ sigstore: true }])],
    basis: [NO_LOCKOUT],
    note: "No token lockout is documented.",
  },
  {
    ecosystem: "go",
    threat: "D",
    mechanisms: [],
    notApplicable: true,
    basis: [{ baseline: "scoped_expiring_tokens" }],
    note: "Nothing is uploaded, so there is no credential to bypass CI with.",
  },
  {
    ecosystem: "maven",
    threat: "D",
    mechanisms: [
      m("PGP signature checked against the publisher's key", "PGP check (plugin)", "opt-in:consumer", "A stolen token alone does not give the publisher's key; Gradle's dependency verification or the pgpverify plugin, when configured with the expected keys, fails the build. Maven does not check.", [{ baseline: "client_verifies_signature" }, { sigstore: true }], { measured: "pgp_signature" }),
    ],
    basis: [{ ecosystemFact: "mavenPortalApi" }],
    note: "No trusted publishing: every deployment uses a user token.",
  },
  {
    ecosystem: "packagist",
    threat: "D",
    mechanisms: [],
    notApplicable: true,
    basis: [{ baseline: "scoped_expiring_tokens" }],
    note: "Nothing is uploaded, so there is no credential to bypass CI with.",
  },

  // (E) Publish a new malicious package or typosquat
  {
    ecosystem: "pypi",
    threat: "E",
    mechanisms: [m("Confusable names rejected", "confusable names", "partial", "After folding . _ - and l/i→1, o→0; other misspellings pass.", [{ policy: "confusable_names_blocked" }])],
    excluded: [x("Quarantine on report", "acts after a report, once the package is installable", [{ policy: "upload_scanning" }])],
    basis: [{ policy: "owned_namespaces" }],
    note: "One flat namespace.",
  },
  {
    ecosystem: "npm",
    threat: "E",
    mechanisms: [
      m("Confusable names rejected", "confusable names", "partial", "Names equal to an existing one without punctuation; other misspellings pass.", [{ policy: "confusable_names_blocked" }]),
      m("Scopes", "@scope", "opt-in:maintainer", "@scope/ names belong to a user or organisation; unscoped names are first come, first served.", [{ policy: "owned_namespaces" }]),
    ],
    excluded: [x("Takedown to a security holding package", "after the fact; detection is not documented", [{ policy: "upload_scanning" }])],
  },
  {
    ecosystem: "crates",
    threat: "E",
    mechanisms: [m("- and _ variants rejected", "-/_ canonical", "partial", "Other misspellings pass.", [{ policy: "confusable_names_blocked" }])],
    excluded: [x("Typosquat alerts and malware removal", "the check runs after publication and only alerts the team", [{ policy: "upload_scanning" }])],
    basis: [{ policy: "owned_namespaces" }],
    note: "One flat namespace.",
  },
  {
    ecosystem: "rubygems",
    threat: "E",
    mechanisms: [
      m("Confusable names rejected", "confusable names", "partial", "Equal to an established gem's name ignoring case, _ and -.", [{ policy: "confusable_names_blocked" }]),
      m("Upload analysis", "upload analysis", "partial", "Static and dynamic analysis of every upload, manual review of high scores.", [{ policy: "upload_scanning" }], { uncertain: "The source does not say whether a flagged upload is held back before it can be installed." }),
    ],
    basis: [{ policy: "owned_namespaces" }],
    note: "One flat namespace.",
  },
  {
    ecosystem: "go",
    threat: "E",
    mechanisms: [m("Names are domains or repository paths", "owned paths", "enforced", "Nobody can publish into another's domain or repository; a lookalike path under another account is not blocked.", [{ policy: "owned_namespaces" }])],
    basis: [{ policy: "upload_scanning" }],
    note: "No upload scanning: the mirror caches what the VCS serves.",
  },
  {
    ecosystem: "maven",
    threat: "E",
    mechanisms: [m("Verified namespaces", "verified groupId", "enforced", "A groupId needs a DNS or code-host proof before publishing.", [{ policy: "owned_namespaces" }])],
    excluded: [x("Removal after reports", "after the fact; no documented analysis of uploads", [{ policy: "upload_scanning" }])],
  },
  {
    ecosystem: "packagist",
    threat: "E",
    mechanisms: [
      m("Owned vendor prefixes", "vendor prefix", "enforced", "The first account to publish under a vendor owns it.", [{ policy: "owned_namespaces" }]),
      m("Confusable vendors rejected", "confusable vendors", "partial", "One edit from a vendor with the same package name, if that package has ≥ 1M downloads.", [{ policy: "confusable_names_blocked" }]),
      m("Malware feed blocked by Composer", "malware feed", "partial", "Aikido detections in the metadata, since 2026-03; Composer 2.10 refuses flagged versions.", [{ policy: "upload_scanning" }]),
    ],
  },

  // (F) Tamper with a mirror or the registry's served artifacts
  {
    ecosystem: "pypi",
    threat: "F",
    mechanisms: [],
    excluded: [
      x("pip checks the index's sha256", "the hash comes from the index the mirror serves; PEP 458 is not deployed", [{ baseline: "install_verifies_hash" }, { baseline: "client_verifies_signature" }]),
      x("Lockfile hashes", "written from the same mirror, so they trust it on first use", [{ baseline: "lockfile_pins_hashes" }]),
    ],
  },
  {
    ecosystem: "npm",
    threat: "F",
    mechanisms: [],
    excluded: [
      x("Registry signatures (dist.signatures)", "signed by npm on every tarball, but no client checks them before install: only `npm audit signatures`, which runs on a tree already installed", [{ baseline: "client_verifies_signature" }], "registry_integrity"),
      AUDIT_AFTER_INSTALL(),
      x("Integrity hash check", "dist.integrity comes from the packument the mirror serves", [{ baseline: "install_verifies_hash" }]),
      x("Lockfile integrity", "written from the same mirror, so it trusts it on first use", [{ baseline: "lockfile_pins_hashes" }]),
    ],
  },
  {
    ecosystem: "crates",
    threat: "F",
    mechanisms: [],
    excluded: [
      x("Cargo checks the index's sha256", "the index is unsigned and served by the same mirror", [{ baseline: "install_verifies_hash" }, { baseline: "client_verifies_signature" }]),
      x("Cargo.lock checksums", "written from the same mirror, so they trust it on first use", [{ baseline: "lockfile_pins_hashes" }]),
    ],
  },
  {
    ecosystem: "rubygems",
    threat: "F",
    mechanisms: [m("Signed gems", "-P MediumSecurity", "opt-in:maintainer+consumer", "Legacy X.509 signatures, checked before install with a trust policy; the maintainer must sign and the consumer opt in; rarely used.", [{ baseline: "client_verifies_signature" }])],
    excluded: [
      x("Bundler checks the index's checksums", "the compact index is served by the same mirror", [{ baseline: "install_verifies_hash" }]),
      x("Gemfile.lock checksums", "opt-in, and written from the same mirror", [{ baseline: "lockfile_pins_hashes" }]),
    ],
  },
  {
    ecosystem: "go",
    threat: "F",
    mechanisms: [
      m("Checksum database", "sum.golang.org", "enforced", "Checked by default against a signed, logged tree the mirror cannot alter.", [{ baseline: "install_verifies_hash" }, { baseline: "client_verifies_signature" }], { measured: "registry_integrity" }),
    ],
  },
  {
    ecosystem: "maven",
    threat: "F",
    mechanisms: [m("PGP signature check", "PGP check (plugin)", "opt-in:consumer", "Gradle's dependency verification or a plugin, with the expected keys; Maven does not check.", [{ baseline: "client_verifies_signature" }], { measured: "pgp_signature" })],
    excluded: [x("Checksum check", "the .sha1 files come from the same server, and Maven 3 only warns", [{ baseline: "install_verifies_hash" }])],
    basis: [{ baseline: "lockfile_pins_hashes" }],
    note: "No lockfile.",
  },
  {
    ecosystem: "packagist",
    threat: "F",
    mechanisms: [],
    basis: [{ baseline: "install_verifies_hash" }, { baseline: "lockfile_pins_hashes" }, { baseline: "client_verifies_signature" }],
    note: "dist.shasum is empty for forge-hosted archives, and composer.lock pins the commit, not the archive's bytes; nothing is signed.",
  },

  // (G) Run code through an install hook
  {
    ecosystem: "pypi",
    threat: "G",
    mechanisms: [m("Binary-only installs", "--only-binary", "opt-in:consumer", "Wheels run no code, but a source distribution runs its build backend unless `--only-binary :all:` refuses it.", [{ baseline: "no_install_code_execution" }])],
  },
  {
    ecosystem: "npm",
    threat: "G",
    mechanisms: [m("Install scripts off by default", "scripts opt-in (npm 12)", "enforced", "npm 12 runs no dependency install script unless allowed, since 2026-07.", [{ baseline: "no_install_code_execution" }])],
  },
  {
    ecosystem: "crates",
    threat: "G",
    mechanisms: [],
    basis: [{ baseline: "no_install_code_execution" }],
    note: "Build scripts and procedural macros of dependencies run at build time.",
  },
  {
    ecosystem: "rubygems",
    threat: "G",
    mechanisms: [],
    basis: [{ baseline: "no_install_code_execution" }],
    note: "Native extensions run extconf.rb on install.",
  },
  {
    ecosystem: "go",
    threat: "G",
    mechanisms: [m("No code at fetch or build", "design goal", "enforced", "An explicit design goal of the go command.", [{ baseline: "no_install_code_execution" }])],
  },
  {
    ecosystem: "maven",
    threat: "G",
    mechanisms: [m("Resolution runs no dependency code", "no code at resolution", "enforced", "Resolving and downloading dependencies runs none of their code; build plugins run by the consumer's choice, and from JDK 23 javac needs an option to run classpath annotation processors (earlier JDKs ran them).", [{ baseline: "no_install_code_execution" }])],
  },
  {
    ecosystem: "packagist",
    threat: "G",
    mechanisms: [m("Root scripts only; plugins allowed explicitly", "allow-plugins", "enforced", "Only the root package's scripts run; dependency plugins need allow-plugins (Composer 2.2+).", [{ baseline: "no_install_code_execution" }])],
  },

  // (H) Run code on import or at runtime
  ...(["pypi", "npm", "crates", "rubygems", "go", "maven", "packagist"] as const).map((ecosystem): CoverageCell => ({ ecosystem, threat: "H", mechanisms: [], unsourced: NO_RUNTIME_SOURCE })),
];

export function coverageOf(ecosystem: EcosystemId, threat: ThreatId): CoverageCell {
  const cell = COVERAGE.find((c) => c.ecosystem === ecosystem && c.threat === threat);
  if (!cell) throw new Error(`no coverage cell for ${ecosystem}/${threat}`);
  return cell;
}

/**
 * The paper's placeholder Table II, as cell levels, so the report can list where the re-derived
 * matrix differs and why (REVIEW_FIXES.md). `M` maintainer, `C` consumer, `R` registry.
 */
export const PAPER_TABLE_II: Record<EcosystemId, Record<ThreatId, string>> = {
  npm: { A: "opt-in M", B: "none", C: "none", D: "opt-in M+C", E: "partial R", F: "opt-in C", G: "enforced", H: "none" },
  pypi: { A: "enforced", B: "none", C: "none", D: "opt-in M", E: "partial R", F: "none", G: "opt-in C", H: "none" },
  crates: { A: "opt-in M", B: "none", C: "none", D: "opt-in M", E: "partial R", F: "none", G: "none", H: "none" },
  rubygems: { A: "opt-in M", B: "none", C: "none", D: "opt-in M", E: "partial R", F: "none", G: "none", H: "none" },
  go: { A: "n/a", B: "none", C: "none", D: "n/a", E: "enforced", F: "enforced", G: "enforced", H: "none" },
  maven: { A: "none", B: "none", C: "none", D: "none", E: "enforced", F: "none", G: "enforced", H: "none" },
  packagist: { A: "n/a", B: "none", C: "none", D: "n/a", E: "enforced", F: "none", G: "enforced", H: "none" },
};

/** The cell's level in Table II's notation: "opt-in M+C", "partial R". */
export function shortLevel(c: CoverageCell): string {
  const level = cellLevel(c);
  if (level === "partial") return "partial R";
  if (level !== "opt-in") return level;
  return `opt-in ${cellActors(c).map((a) => (a === "maintainer" ? "M" : "C")).join("+")}`;
}
