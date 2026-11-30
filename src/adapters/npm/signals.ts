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
import { isSemverPrerelease, type KeptVersion, type VersionLike } from "../../core/versions.ts";
import { namesRepositoryAndCommit } from "../../core/wire.ts";
import type { FieldTrace, SignalPoint } from "../../types.ts";
import type { npmAttestations, npmPackument } from "./endpoints.ts";
import { isNpmSecurityPlaceholder, npmTrustEvidence } from "./helpers.ts";

export function extractNpmSignals(args: {
  packageName: string;
  packument: Validated<typeof npmPackument>;
  kept: readonly KeptVersion<VersionLike>[];
  attestations: ReadonlyMap<string, Validated<typeof npmAttestations>>;
  asOf: Date;
}): SignalPoint[] {
  const { packageName, packument, kept, attestations, asOf } = args;
  const out: SignalPoint[] = [];

  for (const { record, isLatest, quarterAnchors } of kept) {
    const v = record.version;
    const rctx: ReleaseContext = {
      ecosystem: "npm",
      package: packageName,
      version: v,
      isLatest,
      quarterAnchors,
      publishedAt: record.publishedAt,
    };

    const tp = packument.field("versions", v, "_npmUser", "trustedPublisher");
    out.push(
      releaseSignal(rctx, {
        signal: "trusted_publishing",
        value: tp.value != null ? "true" : "false",
        availability: "observable",
        traces: [tp.trace],
      }),
    );

    const attObj = packument.field("versions", v, "dist", "attestations");
    const attUrl = packument.field<string>("versions", v, "dist", "attestations", "url");
    out.push(
      releaseSignal(rctx, {
        signal: "signed",
        value: attObj.value != null ? "true" : "false",
        availability: "observable",
        traces: [attObj.trace],
      }),
    );

    if (attObj.value == null) {
      out.push(
        releaseSignal(rctx, {
          signal: "source_named",
          value: "false",
          availability: "observable",
          details: {
            claimLevel: "none",
            hasSignedBundle: false,
            claimRead: null,
            repository: null,
            commit: null,
            workflow: null,
          },
          traces: [attObj.trace],
        }),
      );
    } else {
      const bundle = attestations.get(v);
      const slsaIdx =
        bundle?.data?.attestations?.findIndex((a) =>
          a.predicateType?.includes("slsa.dev/provenance"),
        ) ?? -1;

      if (!bundle?.ok || slsaIdx < 0) {
        out.push(
          releaseSignal(rctx, {
            signal: "source_named",
            value: "false",
            availability: "observable",
            details: {
              claimLevel: "signed",
              hasSignedBundle: true,
              // A bundle that was read but holds no SLSA statement names no source; only an
              // unreadable bundle (an error status) is an unread claim.
              claimRead: Boolean(bundle?.ok),
              repository: null,
              commit: null,
              workflow: null,
            },
            traces: [attUrl.trace, ...(bundle ? [bundle.statusTrace()] : [])],
          }),
        );
      } else {
        const slsa = bundle.decoded(
          "slsa",
          "attestations",
          slsaIdx,
          "bundle",
          "dsseEnvelope",
          "payload",
        );
        const claim = slsa.data;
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
            traces:
              claim !== null
                ? [
                    attUrl.trace,
                    slsa.trace("repository"),
                    slsa.trace("commit"),
                    slsa.trace("workflow"),
                  ]
                : [attUrl.trace, slsa.rawTrace],
          }),
        );
      }
    }

    const sig = packument.field("versions", v, "dist", "signatures", 0);
    out.push(
      releaseSignal(rctx, {
        signal: "registry_integrity",
        value: sig.value != null ? "true" : "false",
        availability: "observable",
        mandatory: true,
        traces: [sig.trace],
      }),
      releaseNoMechanism(rctx, "rubygems_mfa_required", "not_applicable"),
    );
  }

  const latestRecord = kept.find((k) => k.isLatest)?.record ?? null;
  const pkgCtx = {
    ecosystem: "npm" as const,
    package: packageName,
    latestVersion: latestRecord?.version ?? null,
    latestPublishDate: latestRecord?.publishedAt ?? null,
  };

  const inactivity = evaluateInactivity(
    kept.map(({ record }) => ({
      publishedAt: record.publishedAt,
      traces: [packument.field("time", record.version).trace],
    })),
    asOf,
    packument.field("time").trace,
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
      value: "unknown",
      availability: "not_exposed",
      ruleId: "npm.token_lockout.not_exposed",
      traces: [],
    }),
  );

  const versions = packument.data?.versions ?? {};
  const timeMap = packument.data?.time ?? {};
  const trustReleases: TracedTrustRelease[] = Object.entries(versions)
    .filter(([v]) => !isNpmSecurityPlaceholder(v))
    .map(([version, m]) => {
      const rawTime = timeMap[version];
      const publishedAt = typeof rawTime === "string" ? rawTime : null;
      const evidence = npmTrustEvidence(m);
      const traces: FieldTrace[] = [
        packument.field("versions", version, "_npmUser").trace,
        packument.field("versions", version, "dist", "attestations").trace,
      ];
      return {
        version,
        publishedAt,
        prerelease: isSemverPrerelease(version),
        evidence,
        traces,
      };
    });
  const history = evaluateTrustHistory(trustReleases, latestRecord?.version ?? null, asOf);
  if (history) {
    out.push(trustDowngradeSignal(pkgCtx, history, "all_releases"));
  }

  return out;
}
