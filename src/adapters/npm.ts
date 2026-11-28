/**
 * npm adapter.
 *
 * One full packument per package carries every version's `dist` block, the `time` map the
 * backfill needs, and `maintainers` — the abbreviated packument drops the last two, so the
 * multi-megabyte full form is mandatory (docs/registries.md#npm).
 *
 * Trusted publishing is *observable* on npm: versions published through it carry
 * `_npmUser.trustedPublisher`. Verified live against `sigstore@5.0.0` on 2026-10-13.
 *
 * MFA is not read per release: npm's 2FA rules are registry policy (src/facts/policies.ts), and
 * no response shows whether the account behind a publish used a second factor.
 *
 * The source claim (repository, commit, workflow) is read from the SLSA statement in each kept
 * release's attestation bundle (`dist.attestations.url`), one request per attested release. The
 * trust history reads the packument alone: npm accepts provenance only as an SLSA statement from a
 * CI provider, which names repository and commit, so provenance there is the "source named" level.
 *
 * npm replaces a package it takes down with a security holding package, `0.0.1-security`
 * (and `.0`, `.1`, … when the name is taken down again). Those versions are npm's, not the
 * publisher's, and are left out of every count; a package with nothing else left is no package.
 */

import type { Candidate, ExtractedPackage, FetchResult } from "../types.ts";
import type { HttpClient, Source } from "../http/client.ts";
import { GatheringAdapter, type RunContext } from "./types.ts";
import { RANKING_CACHE_KEY, rankFromEcosystems } from "./ecosystems.ts";
import {
  type KeptVersion,
  type VersionRecord,
  cleanRepoUrl,
  notExposed,
  observed,
  selectKeptVersions,
  withdrawalIn,
} from "../extract/signals.ts";
import { withdrawalWindowStart } from "../extract/quarters.ts";
import { isSemverPrerelease } from "../extract/versions.ts";
import { trustHistory, type TrustLevel, type TrustRelease } from "../extract/trust.ts";
import type { SourceClaim } from "../extract/fulcio.ts";
import type { PersonalData } from "../publish/redact.ts";

const DOWNLOADS = "https://api.npmjs.org/downloads/point/last-month";

/** The bulk downloads endpoint accepts at most 128 unscoped names per call. */
const BULK_LIMIT = 128;

/**
 * npm's security holding package: what npm publishes under a name after removing every release
 * of it (src/facts/policies.ts, upload scanning). `5.0.0-security.0` and the like are real
 * releases, so only the `0.0.1` placeholder counts.
 */
export function isSecurityPlaceholder(version: string): boolean {
  return /^0\.0\.1-security(\.\d+)?$/.test(version);
}

/** Scoped names keep their `@` but must encode the `/`, or the registry reads a path. */
export function packumentUrl(name: string): string {
  return `https://registry.npmjs.org/${name.replace("/", "%2F")}`;
}

interface Manifest {
  /** Set by `npm deprecate`: the version still installs, with a warning. */
  deprecated?: string;
  /** `approver` marks a staged publish, approved by a second maintainer. */
  _npmUser?: { name?: string; trustedPublisher?: { id?: string; oidcConfigId?: string }; approver?: unknown };
  dist?: {
    signatures?: Array<{ keyid?: string; sig?: string }>;
    attestations?: { url?: string; provenance?: { predicateType?: string } };
  };
}

export interface Packument {
  "dist-tags"?: { latest?: string };
  time?: Record<string, string>;
  versions?: Record<string, Manifest>;
  maintainers?: unknown[];
  repository?: string | { url?: string };
}

/** `registry.npmjs.org/-/npm/v1/attestations/{p}@{v}`: the publish attestation and the SLSA provenance. */
export interface AttestationsResponse {
  attestations?: Array<{ predicateType?: string; bundle?: { dsseEnvelope?: { payload?: string } } }>;
}

interface Raw {
  doc: Packument;
  res: FetchResult;
  kept: KeptVersion<VersionRecord>[];
  /** The attestation bundles of kept releases that have them, keyed by version. */
  attestations: Map<string, { data: AttestationsResponse | null; res: FetchResult }>;
}

const SRC = "registry.npmjs.org/{p} versions[v]";

export class NpmAdapter extends GatheringAdapter<Raw> {
  readonly id = "npm" as const;
  readonly rankFrame = "downloads" as const;

  /**
   * Seeds from ecosyste.ms, then re-counts with npm's own downloads API so the published
   * number is first-party. The seed is oversampled because re-counting can reorder it.
   */
  async rank(n: number, http: HttpClient): Promise<Candidate[]> {
    const seed = await rankFromEcosystems(http, {
      ecosystem: this.id,
      registry: "npmjs.org",
      sort: "downloads",
      n: Math.ceil(n * 1.2),
    });

    const counts = await this.#downloadCounts(seed.map((p) => p.name), http);
    return seed
      .map((p) => ({ name: p.name, downloads: counts.get(p.name) ?? p.downloads }))
      .filter((p): p is { name: string; downloads: number } => p.downloads != null)
      .sort((a, b) => b.downloads - a.downloads)
      .slice(0, n)
      .map((p, i) => ({
        ecosystem: this.id,
        name: p.name,
        layer: "top" as const,
        rank: i + 1,
        rankFrame: this.rankFrame,
        downloadCount: p.downloads,
        dependentCount: null,
      }));
  }

  async #downloadCounts(names: string[], http: HttpClient): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const opts = { ecosystem: this.id, package: RANKING_CACHE_KEY };
    // The bulk endpoint rejects scoped names, so those are counted one by one.
    const unscoped = names.filter((n) => !n.startsWith("@"));
    const scoped = names.filter((n) => n.startsWith("@"));

    for (let i = 0; i < unscoped.length; i += BULK_LIMIT) {
      const batch = unscoped.slice(i, i + BULK_LIMIT);
      const { data } = await http.getJson<Record<string, { downloads?: number } | null>>(
        `${DOWNLOADS}/${batch.join(",")}`,
        opts,
      );
      for (const [name, row] of Object.entries(data ?? {})) {
        if (typeof row?.downloads === "number") out.set(name, row.downloads);
      }
    }
    for (const name of scoped) {
      const { data } = await http.getJson<{ downloads?: number }>(`${DOWNLOADS}/${name}`, opts);
      if (typeof data?.downloads === "number") out.set(name, data.downloads);
    }
    return out;
  }

  protected async gather(candidate: Candidate, src: Source, ctx: RunContext): Promise<Raw> {
    const { data, res } = await src.getJson<Packument>(packumentUrl(candidate.name), {
      ecosystem: this.id,
      package: candidate.name,
      // Explicitly *not* the abbreviated install format, which drops `time` and `maintainers`.
      headers: { Accept: "application/json" },
    });
    if (!data?.versions) throw new Error(`npm has no package "${candidate.name}" (HTTP ${res.status})`);

    const records: VersionRecord[] = Object.keys(data.versions)
      .filter((version) => !isSecurityPlaceholder(version))
      .map((version) => ({ version, publishedAt: data.time?.[version] ?? null, prerelease: isSemverPrerelease(version) }));
    // A taken-down package's `latest` is the placeholder, which is not in `records`; the fallback
    // then finds nothing, and the package is no package.
    const kept = selectKeptVersions(records, data["dist-tags"]?.latest ?? null, ctx.asOf);
    const attestations: Raw["attestations"] = new Map();
    for (const { record } of kept) {
      const url = data.versions[record.version]?.dist?.attestations?.url;
      if (url) attestations.set(record.version, await src.getJson<AttestationsResponse>(url, { ecosystem: this.id, package: candidate.name }));
    }
    return { doc: data, res, kept, attestations };
  }

  protected build(candidate: Candidate, raw: Raw, ctx: RunContext): ExtractedPackage {
    const { doc, kept } = raw;
    const versions = doc.versions ?? {};
    const latest = kept.find((k) => k.isLatest)?.record;
    const removed = Object.keys(versions).every(isSecurityPlaceholder);

    return {
      ecosystem: this.id,
      name: candidate.name,
      latestVersion: latest?.version ?? [doc["dist-tags"]?.latest].find((v) => v != null && !isSecurityPlaceholder(v)) ?? null,
      latestPublishDate: latest?.publishedAt ?? null,
      maintainerCount: Array.isArray(doc.maintainers) ? doc.maintainers.length : null,
      maintainerCountSource: Array.isArray(doc.maintainers) ? "packument maintainers[]" : "unavailable",
      repositoryUrl: cleanRepoUrl(typeof doc.repository === "string" ? doc.repository : doc.repository?.url),
      fetchError: null,
      versions: kept.map(({ record, isLatest, quarterAnchor }) => ({
        version: record.version,
        publishedAt: record.publishedAt,
        isLatest,
        quarterAnchor,
        signals: [...signalsFor(versions[record.version] ?? {}, raw.res), MFA],
        ...(raw.attestations.has(record.version) ? { claim: slsaClaim(raw.attestations.get(record.version)!.data) } : {}),
      })),
      withdrawals: removed ? [] : withdrawalsOf(doc, ctx.asOf),
      trust: removed ? null : trustHistory(trustReleases(doc), latest?.version ?? null, ctx.asOf),
      ...(removed ? { notPackage: NO_RELEASE_LEFT } : {}),
    };
  }
}

function signalsFor(m: Manifest, res: FetchResult) {
  const tp = m._npmUser?.trustedPublisher;
  const att = m.dist?.attestations;
  const predicate = att?.provenance?.predicateType;
  const slsa = att?.url && predicate?.includes("slsa.dev/provenance") ? `${att.url} (${predicate})` : null;
  const sig = m.dist?.signatures?.[0];

  return [
    observed(
      "identity_publish",
      tp ? `${tp.id ?? "unknown"} trusted publisher (${tp.oidcConfigId ?? "no config id"})` : null,
      `${SRC}._npmUser.trustedPublisher`,
      res,
    ),
    // The provenance bundle is a Sigstore signature over the tarball digest, made by the
    // publisher's CI identity. `dist.signatures` does not count here: the registry applies
    // it to every tarball, so a hijacked account's upload is "signed" too.
    observed("artifact_signature", att?.url ?? null, `${SRC}.dist.attestations (Sigstore, publisher CI identity)`, res),
    // Registry-applied on serve, including to 2016-era tarballs (docs/registries.md#npm).
    observed(
      "registry_integrity",
      sig ? `registry signature, keyid ${sig.keyid ?? "unknown"}` : null,
      `${SRC}.dist.signatures (registry-applied)`,
      res,
    ),
    observed("build_provenance", slsa, `${SRC}.dist.attestations.provenance.predicateType`, res),
    // SLSA provenance names the source repository and commit, signed by the builder.
    observed("source_link", slsa, `${SRC}.dist.attestations (SLSA resolvedDependencies)`, res),
    // npm provenance is only accepted from public repositories, and its statements are
    // logged in the public Rekor instance.
    observed("transparency_log", att?.url ?? null, `${SRC}.dist.attestations (Sigstore, Rekor-logged)`, res),
  ];
}

/**
 * pnpm's `getTrustEvidence` (source `pnpmTrustChecks`) on the paper's ladder, for one version's
 * manifest: staged publish, trusted publisher with provenance, provenance (an SLSA statement, which
 * on npm always names the source), an attestation of another predicate (signed), none.
 */
export function trustEvidence(m: Manifest): TrustLevel {
  if (m._npmUser?.approver) return "staged_publish";
  const att = m.dist?.attestations;
  const slsa = att?.provenance?.predicateType?.includes("slsa.dev/provenance") ?? false;
  if (m._npmUser?.trustedPublisher && slsa) return "trusted_publisher_source";
  if (slsa) return "source_named";
  if (att?.url) return "signed";
  return "none";
}

/**
 * Repository, commit and workflow from the SLSA provenance statement. SLSA v1 (npm since 2023-09):
 * `buildDefinition.externalParameters.workflow` and the first `resolvedDependencies` entry; v0.2:
 * `invocation.configSource`. Null when the response holds no readable SLSA statement.
 */
export function slsaClaim(data: AttestationsResponse | null): SourceClaim | null {
  const slsa = data?.attestations?.find((a) => a.predicateType?.includes("slsa.dev/provenance"));
  let statement: { predicate?: Record<string, any> } | null = null;
  try {
    statement = JSON.parse(Buffer.from(slsa?.bundle?.dsseEnvelope?.payload ?? "", "base64").toString("utf8"));
  } catch {
    return null;
  }
  const p = statement?.predicate;
  if (!p) return null;
  const params = p.buildDefinition?.externalParameters ?? {};
  const dep = p.buildDefinition?.resolvedDependencies?.[0] ?? p.materials?.[0];
  const config = p.invocation?.configSource;
  const uri: string | undefined = dep?.uri ?? config?.uri;
  const repoFromUri = uri ? uri.replace(/^git\+/, "").replace(/@[^@]*$/, "") : null;
  const commit = dep?.digest?.gitCommit ?? dep?.digest?.sha1 ?? config?.digest?.sha1 ?? null;
  const wf = params.workflow;
  const workflow = wf?.path ? `${wf.path}${wf.ref ? `@${wf.ref}` : ""}` : (config?.entryPoint ?? params.entryPoint ?? null);
  return { repository: wf?.repository ?? repoFromUri ?? null, commit, workflow };
}

/** Every listed release with its evidence; pnpm reads the same `versions` and `time`. */
function trustReleases(doc: Packument): TrustRelease[] {
  return Object.entries(doc.versions ?? {})
    .filter(([v]) => !isSecurityPlaceholder(v))
    .map(([version, m]) => ({ version, publishedAt: doc.time?.[version] ?? null, prerelease: isSemverPrerelease(version), evidence: trustEvidence(m) }));
}

/** Why a package whose every listed version is a placeholder is no package. */
export const NO_RELEASE_LEFT = "npm removed every release; only its security holding package (0.0.1-security) is left";

/**
 * The packument's `time` map keeps an entry for every version ever published, including
 * unpublished ones that `versions` no longer lists; `deprecated` marks the rest. Placeholders
 * are npm's, so neither their publication nor their removal is the publisher's withdrawal.
 */
function withdrawalsOf(doc: Packument, asOf: Date) {
  const since = withdrawalWindowStart(asOf);
  const all = Object.entries(doc.time ?? {})
    .filter(([k]) => k !== "created" && k !== "modified" && !isSecurityPlaceholder(k))
    .map(([version, publishedAt]) => ({ version, publishedAt }));
  const versions = doc.versions ?? {};
  return [
    withdrawalIn("unpublished", all.map((v) => ({ ...v, withdrawn: !(v.version in versions) })), since, asOf),
    withdrawalIn("deprecated", all.map((v) => ({ ...v, withdrawn: Boolean(versions[v.version]?.deprecated) })), since, asOf),
  ];
}

/**
 * npm requires 2FA of high-impact maintainers and restricts tokens that bypass it, but which
 * account published a release, and whether it used a second factor, is in no public response.
 */
const MFA = notExposed("mfa_enforced", "npm's 2FA rules are registry policy (policies table); no response shows whether a publish used 2FA");

/**
 * Fields that name people in npm's responses (docs/development.md, Publishing the cache). The
 * star list's keys are usernames, so it is emptied; `_npmUser` keeps `trustedPublisher`, which
 * the identity signal reads.
 */
export const PERSONAL_DATA: PersonalData[] = [
  {
    ecosystem: "npm",
    endpoint: "registry.npmjs.org/{p} (packument)",
    matches: (url) => url.startsWith("https://registry.npmjs.org/"),
    paths: ["author", "maintainers", "contributors", "versions.*.author", "versions.*.maintainers", "versions.*.contributors", "versions.*._npmUser"],
    keep: ["trustedPublisher"],
    empty: ["users"],
  },
]
