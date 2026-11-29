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
  mavenJarAscHead,
  mavenJarSlsaHead,
  mavenMetadataXml,
  mavenPomAscHead,
  mavenPomHead,
  mavenPomSigstore,
} from "./endpoints.ts";

export interface MavenVersionProbe {
  pomAsc: Validated<typeof mavenPomAscHead>;
  pomSigstore: Validated<typeof mavenPomSigstore>;
  jarAsc: Validated<typeof mavenJarAscHead> | null;
  jarSlsa: Validated<typeof mavenJarSlsaHead>;
}

export interface MavenVersionRecord {
  version: string;
  publishedAt: string | null;
  /** Never a quarter anchor (methodology §2); set for a `<release>` fallback that is one. */
  prerelease: boolean;
  pomHead: Validated<typeof mavenPomHead> | null;
}

function readMavenBundleClaim(
  sigstore: Validated<typeof mavenPomSigstore>,
): { claim: SourceClaim | null; traces: FieldTrace[] } {
  const vm = sigstore.data?.verificationMaterial;
  const certPath = vm?.certificate?.rawBytes
    ? (["verificationMaterial", "certificate", "rawBytes"] as const)
    : vm?.x509CertificateChain?.certificates?.[0]?.rawBytes
      ? (["verificationMaterial", "x509CertificateChain", "certificates", 0, "rawBytes"] as const)
      : null;
  if (!certPath) return { claim: null, traces: [sigstore.statusTrace()] };
  const dec = sigstore.decoded("fulcio", ...certPath);
  if (!dec.data) return { claim: null, traces: [dec.rawTrace] };
  return {
    claim: dec.data,
    traces: [dec.trace("repository"), dec.trace("commit"), dec.trace("workflow")],
  };
}

export function extractMavenSignals(args: {
  packageName: string;
  metadataXml: Validated<typeof mavenMetadataXml>;
  kept: readonly KeptVersion<MavenVersionRecord>[];
  probes: ReadonlyMap<string, MavenVersionProbe>;
  asOf: Date;
}): SignalPoint[] {
  const { packageName, metadataXml, kept, probes, asOf } = args;
  const out: SignalPoint[] = [];

  for (const { record, isLatest, quarterAnchors } of kept) {
    const rctx: ReleaseContext = {
      ecosystem: "maven",
      package: packageName,
      version: record.version,
      isLatest,
      quarterAnchors,
      publishedAt: record.publishedAt,
    };

    const p = probes.get(record.version)!;
    const statusTraces: FieldTrace[] = [
      p.pomAsc.statusTrace(),
      p.pomSigstore.statusTrace(),
      ...(p.jarAsc ? [p.jarAsc.statusTrace()] : []),
      p.jarSlsa.statusTrace(),
    ];
    const anySigned =
      p.pomAsc.ok || p.pomSigstore.ok || Boolean(p.jarAsc?.ok) || p.jarSlsa.ok;

    out.push(
      releaseNoMechanism(rctx, "trusted_publishing", "no_mechanism"),
      releaseSignal(rctx, {
        signal: "signed",
        value: anySigned ? "true" : "false",
        availability: "observable",
        mandatory: true,
        traces: statusTraces,
      }),
    );

    if (p.pomSigstore.ok) {
      const { claim, traces } = readMavenBundleClaim(p.pomSigstore);
      const named = namesRepositoryAndCommit(claim);
      out.push(
        releaseSignal(rctx, {
          signal: "source_named",
          value: named ? "true" : "false",
          availability: "observable",
          details: {
            claimLevel: named ? "source_named" : "signed",
            hasSignedBundle: true,
            claimRead: claim !== null,
            repository: claim?.repository ?? null,
            commit: claim?.commit ?? null,
            workflow: claim?.workflow ?? null,
          },
          traces: [p.pomSigstore.statusTrace(), ...traces],
        }),
      );
    } else {
      out.push(
        releaseSignal(rctx, {
          signal: "source_named",
          value: "false",
          availability: "observable",
          details: {
            claimLevel: anySigned ? "signed" : "none",
            hasSignedBundle: false,
            claimRead: null,
            repository: null,
            commit: null,
            workflow: null,
          },
          traces: statusTraces,
        }),
      );
    }

    out.push(
      releaseNoMechanism(rctx, "registry_integrity", "no_mechanism"),
      releaseNoMechanism(rctx, "rubygems_mfa_required", "not_applicable"),
    );
  }

  const latestRecord = kept.find((k) => k.isLatest)?.record ?? null;
  const pkgCtx = {
    ecosystem: "maven" as const,
    package: packageName,
    latestVersion: latestRecord?.version ?? null,
    latestPublishDate: latestRecord?.publishedAt ?? null,
  };

  const inactivity = evaluateInactivity(
    kept.map(({ record }) => ({
      publishedAt: record.publishedAt,
      traces: [
        record.pomHead
          ? record.pomHead.ok
            ? record.pomHead.field("last-modified").trace
            : record.pomHead.statusTrace()
          : metadataXml.statusTrace(),
      ],
    })),
    asOf,
    metadataXml.statusTrace(),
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
      ruleId: "maven.token_lockout.no_mechanism",
      traces: [],
    }),
  );

  // Stored-releases lower-bound trust downgrade check
  const trustReleases: TracedTrustRelease[] = kept.map(({ record }) => {
    const p = probes.get(record.version)!;
    const statusTraces: FieldTrace[] = [
      p.pomAsc.statusTrace(),
      p.pomSigstore.statusTrace(),
      ...(p.jarAsc ? [p.jarAsc.statusTrace()] : []),
      p.jarSlsa.statusTrace(),
    ];
    if (p.pomSigstore.ok) {
      const { claim, traces } = readMavenBundleClaim(p.pomSigstore);
      const evidence: TrustLevel = namesRepositoryAndCommit(claim) ? "source_named" : "signed";
      return {
        version: record.version,
        publishedAt: record.publishedAt,
        prerelease: record.prerelease,
        evidence,
        traces: [p.pomSigstore.statusTrace(), ...traces],
      };
    }
    const signed = p.pomAsc.ok || Boolean(p.jarAsc?.ok) || p.jarSlsa.ok;
    return {
      version: record.version,
      publishedAt: record.publishedAt,
      prerelease: record.prerelease,
      evidence: signed ? "signed" : "none",
      traces: statusTraces,
    };
  });

  const history = evaluateTrustHistory(trustReleases, latestRecord?.version ?? null, asOf);
  if (history) {
    out.push(trustDowngradeSignal(pkgCtx, history, "stored_releases"));
  }

  return out;
}
