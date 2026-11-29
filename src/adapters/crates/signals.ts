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
import type { SignalPoint, SignalValue } from "../../types.ts";
import type { CrateVersion, cratesCrateInfo, cratesVersionsPage } from "./endpoints.ts";

export interface CrateVersionRecord {
  version: string;
  publishedAt: string | null;
  prerelease: boolean;
  yanked: boolean;
  raw: CrateVersion;
  page: Validated<typeof cratesVersionsPage>;
  indexInPage: number;
}

export function extractCratesSignals(args: {
  packageName: string;
  records: readonly CrateVersionRecord[];
  kept: readonly KeptVersion<CrateVersionRecord>[];
  crateInfo: Validated<typeof cratesCrateInfo>;
  asOf: Date;
}): SignalPoint[] {
  const { packageName, records, kept, crateInfo, asOf } = args;
  const out: SignalPoint[] = [];

  for (const { record, isLatest, quarterAnchors } of kept) {
    const rctx: ReleaseContext = {
      ecosystem: "crates",
      package: packageName,
      version: record.version,
      isLatest,
      quarterAnchors,
      publishedAt: record.publishedAt,
    };

    const tp = record.page.field("versions", record.indexInPage, "trustpub_data");
    out.push(
      releaseSignal(rctx, {
        signal: "trusted_publishing",
        value: tp.value != null ? "true" : "false",
        availability: "observable",
        traces: [tp.trace],
      }),
      releaseNoMechanism(rctx, "signed", "no_mechanism"),
      releaseNoMechanism(rctx, "source_named", "no_mechanism"),
      releaseNoMechanism(rctx, "registry_integrity", "no_mechanism"),
      releaseNoMechanism(rctx, "rubygems_mfa_required", "not_applicable"),
    );
  }

  const latestRecord = kept.find((k) => k.isLatest)?.record ?? null;
  const pkgCtx = {
    ecosystem: "crates" as const,
    package: packageName,
    latestVersion: latestRecord?.version ?? crateInfo.data?.crate?.default_version ?? null,
    latestPublishDate: latestRecord?.publishedAt ?? null,
  };

  const lockout = crateInfo.field<boolean | null>("crate", "trustpub_only");
  const lockoutVal: SignalValue =
    typeof lockout.value === "boolean" ? (String(lockout.value) as "true" | "false") : "unknown";
  out.push(
    packageSignal(pkgCtx, {
      signal: "token_lockout",
      value: lockoutVal,
      availability: "observable",
      traces: [lockout.trace],
    }),
  );

  const inactivity = evaluateInactivity(
    kept.map(({ record }) => ({
      publishedAt: record.publishedAt,
      traces: [record.page.field("versions", record.indexInPage, "created_at").trace],
    })),
    asOf,
    crateInfo.statusTrace(),
  );
  out.push(
    packageSignal(pkgCtx, {
      signal: "inactive_36m",
      value: inactivity.value,
      availability: "observable",
      traces: inactivity.traces,
    }),
  );

  const trustReleases: TracedTrustRelease[] = records
    .filter((r) => !r.yanked || r.version === latestRecord?.version)
    .map((r) => ({
      version: r.version,
      publishedAt: r.publishedAt,
      prerelease: r.prerelease,
      evidence: r.raw.trustpub_data ? "trusted_publisher" : "none",
      traces: [r.page.field("versions", r.indexInPage, "trustpub_data").trace],
    }));
  const history = evaluateTrustHistory(trustReleases, latestRecord?.version ?? null, asOf);
  if (history) {
    out.push(trustDowngradeSignal(pkgCtx, history, "all_releases"));
  }

  return out;
}
