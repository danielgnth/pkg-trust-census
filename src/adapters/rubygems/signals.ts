import {
  packageSignal,
  releaseNoMechanism,
  releaseSignal,
  type ReleaseContext,
  trustDowngradeSignal,
} from "../../core/combinators.ts";
import type { Validated } from "../../core/endpoint.ts";
import {
  evaluateInactivity,
  evaluateTrustHistory,
  type TracedTrustRelease,
} from "../../core/stats.ts";
import type { KeptVersion } from "../../core/versions.ts";
import { namesRepositoryAndCommit } from "../../core/wire.ts";
import type { FieldTrace, SignalPoint, SourceClaim, TrustLevel } from "../../types.ts";
import type {
  GemVersion,
  rubygemsAttestations,
  rubygemsVersionPage,
  rubygemsVersions,
} from "./endpoints.ts";
import type { RubygemsPusher } from "./helpers.ts";

export interface IndexedGemBuild {
  build: GemVersion;
  index: number;
}

export interface GemVersionRecord {
  version: string;
  publishedAt: string | null;
  earliestBuildIndex: number | null;
  primaryBuild: IndexedGemBuild | undefined;
  prerelease: boolean;
  builds: IndexedGemBuild[];
}

function readFirstFulcioClaim(
  att: Validated<typeof rubygemsAttestations>,
): { claim: SourceClaim | null; traces: FieldTrace[] } {
  const bundles = att.data ?? [];
  for (const [i, b] of bundles.entries()) {
    const certPath = b.verificationMaterial?.certificate?.rawBytes
      ? ([i, "verificationMaterial", "certificate", "rawBytes"] as const)
      : b.verificationMaterial?.x509CertificateChain?.certificates?.[0]?.rawBytes
        ? ([
            i,
            "verificationMaterial",
            "x509CertificateChain",
            "certificates",
            0,
            "rawBytes",
          ] as const)
        : null;
    if (!certPath) continue;
    const dec = att.decoded("fulcio", ...certPath);
    if (dec.data) {
      return {
        claim: dec.data,
        traces: [dec.trace("repository"), dec.trace("commit"), dec.trace("workflow")],
      };
    }
  }
  return { claim: null, traces: [att.field(0).trace] };
}

export function extractRubygemsSignals(args: {
  packageName: string;
  versionsRes: Validated<typeof rubygemsVersions>;
  records: readonly GemVersionRecord[];
  kept: readonly KeptVersion<GemVersionRecord>[];
  attestations: ReadonlyMap<string, Validated<typeof rubygemsAttestations>>;
  pages: ReadonlyMap<string, Validated<typeof rubygemsVersionPage>>;
  asOf: Date;
}): SignalPoint[] {
  const { packageName, versionsRes, records, kept, attestations, pages, asOf } = args;
  const out: SignalPoint[] = [];

  for (const { record, isLatest, quarterAnchors } of kept) {
    const rctx: ReleaseContext = {
      ecosystem: "rubygems",
      package: packageName,
      version: record.version,
      isLatest,
      quarterAnchors,
      publishedAt: record.publishedAt,
    };

    const page = pages.get(record.version)!;
    const att = attestations.get(record.version)!;
    const pushedBy = page.field<RubygemsPusher>("pushedBy");
    const attFirst = att.field(0);
    const hasAttestation = Boolean(att.data?.length);

    // 1. Trusted publishing: HTML "Pushed by" or attestation bundle presence
    if (pushedBy.value?.kind === "trusted_publisher") {
      out.push(
        releaseSignal(rctx, {
          signal: "trusted_publishing",
          value: "true",
          availability: "inferred",
          ruleId: "rubygems.trusted_publishing.version_page",
          traces: [pushedBy.trace],
        }),
      );
    } else if (hasAttestation) {
      out.push(
        releaseSignal(rctx, {
          signal: "trusted_publishing",
          value: "true",
          availability: "inferred",
          ruleId: "rubygems.trusted_publishing.from_attestation",
          traces: [pushedBy.trace, attFirst.trace],
        }),
      );
    } else if (pushedBy.value?.kind === "user") {
      out.push(
        releaseSignal(rctx, {
          signal: "trusted_publishing",
          value: "false",
          availability: "inferred",
          ruleId: "rubygems.trusted_publishing.version_page_user",
          traces: [pushedBy.trace],
        }),
      );
    } else {
      out.push(
        releaseSignal(rctx, {
          signal: "trusted_publishing",
          value: "unknown",
          availability: "inferred",
          ruleId: "rubygems.trusted_publishing.pre_tracking_unknown",
          traces: [page.ok ? pushedBy.trace : page.statusTrace(), attFirst.trace],
        }),
      );
    }

    // 2. Signed & Source named (empty attestation list is `unknown`: legacy gem cert X.509 not exposed)
    if (!hasAttestation) {
      out.push(
        releaseSignal(rctx, {
          signal: "signed",
          value: "unknown",
          availability: "inferred",
          ruleId: "rubygems.signed.sigstore_only",
          traces: [attFirst.trace],
        }),
        releaseSignal(rctx, {
          signal: "source_named",
          value: "unknown",
          availability: "inferred",
          ruleId: "rubygems.source_named.fulcio_cert",
          details: {
            claimLevel: "unknown",
            hasSignedBundle: false,
            claimRead: null,
            repository: null,
            commit: null,
            workflow: null,
          },
          traces: [attFirst.trace],
        }),
      );
    } else {
      const { claim, traces } = readFirstFulcioClaim(att);
      const named = namesRepositoryAndCommit(claim);
      out.push(
        releaseSignal(rctx, {
          signal: "signed",
          value: "true",
          availability: "inferred",
          ruleId: "rubygems.signed.sigstore_only",
          traces: [attFirst.trace],
        }),
        releaseSignal(rctx, {
          signal: "source_named",
          value: named ? "true" : "false",
          availability: "inferred",
          ruleId: "rubygems.source_named.fulcio_cert",
          details: {
            claimLevel: named ? "source_named" : "signed",
            hasSignedBundle: true,
            claimRead: claim !== null,
            repository: claim?.repository ?? null,
            commit: claim?.commit ?? null,
            workflow: claim?.workflow ?? null,
          },
          traces: [attFirst.trace, ...traces],
        }),
      );
    }

    out.push(releaseNoMechanism(rctx, "registry_integrity", "no_mechanism"));

    // 3. Per-release RubyGems MFA opt-in flag
    const mfaField =
      record.primaryBuild !== undefined
        ? versionsRes.field<string>(
            record.primaryBuild.index,
            "metadata",
            "rubygems_mfa_required",
          )
        : versionsRes.field(0);
    out.push(
      releaseSignal(rctx, {
        signal: "rubygems_mfa_required",
        value: mfaField.value === "true" ? "true" : "false",
        availability: "observable",
        traces: [mfaField.trace],
      }),
    );
  }

  const latestRecord = kept.find((k) => k.isLatest)?.record ?? null;
  const pkgCtx = {
    ecosystem: "rubygems" as const,
    package: packageName,
    latestVersion: latestRecord?.version ?? null,
    latestPublishDate: latestRecord?.publishedAt ?? null,
  };

  const inactivity = evaluateInactivity(
    kept.map(({ record }) => ({
      publishedAt: record.publishedAt,
      traces: [
        record.earliestBuildIndex !== null
          ? versionsRes.field(record.earliestBuildIndex, "created_at").trace
          : versionsRes.statusTrace(),
      ],
    })),
    asOf,
    versionsRes.statusTrace(),
  );
  out.push(
    packageSignal(pkgCtx, {
      signal: "inactive_36m",
      value: inactivity.value,
      availability: "observable",
      traces: inactivity.traces,
    }),
    packageSignal(pkgCtx, {
      signal: "token_lockout",
      value: "false",
      availability: "no_mechanism",
      ruleId: "rubygems.token_lockout.no_mechanism",
      traces: [],
    }),
  );

  const trustReleases: TracedTrustRelease[] = records.map((r) => {
    const att = attestations.get(r.version);
    if (!att || !att.data?.length) {
      const trace = att
        ? att.field(0).trace
        : recordBuildTrace(versionsRes, r.earliestBuildIndex);
      return {
        version: r.version,
        publishedAt: r.publishedAt,
        prerelease: r.prerelease,
        evidence: "none",
        traces: [trace],
      };
    }
    const { claim, traces } = readFirstFulcioClaim(att);
    const evidence: TrustLevel = namesRepositoryAndCommit(claim)
      ? "trusted_publisher_source"
      : "signed";
    return {
      version: r.version,
      publishedAt: r.publishedAt,
      prerelease: r.prerelease,
      evidence,
      traces: [att.field(0).trace, ...traces],
    };
  });

  const history = evaluateTrustHistory(trustReleases, latestRecord?.version ?? null, asOf);
  if (history) {
    out.push(trustDowngradeSignal(pkgCtx, history, "all_releases"));
  }

  return out;
}

function recordBuildTrace(
  versionsRes: Validated<typeof rubygemsVersions>,
  idx: number | null,
): FieldTrace {
  return idx !== null ? versionsRes.field(idx, "created_at").trace : versionsRes.statusTrace();
}
