import {
  packageSignal,
  releaseNoMechanism,
  type ReleaseContext,
} from "../../core/combinators.ts";
import type { Validated } from "../../core/endpoint.ts";
import { evaluateInactivity } from "../../core/stats.ts";
import type { KeptVersion, VersionLike } from "../../core/versions.ts";
import type { SignalPoint } from "../../types.ts";
import type { packagistPackage } from "./endpoints.ts";

export function extractPackagistSignals(args: {
  packageName: string;
  pkgRes: Validated<typeof packagistPackage>;
  kept: readonly KeptVersion<VersionLike>[];
  asOf: Date;
}): SignalPoint[] {
  const { packageName, pkgRes, kept, asOf } = args;
  const out: SignalPoint[] = [];

  for (const { record, isLatest, quarterAnchors } of kept) {
    const rctx: ReleaseContext = {
      ecosystem: "packagist",
      package: packageName,
      version: record.version,
      isLatest,
      quarterAnchors,
      publishedAt: record.publishedAt,
    };

    out.push(
      releaseNoMechanism(rctx, "trusted_publishing", "not_applicable"),
      releaseNoMechanism(rctx, "signed", "no_mechanism"),
      releaseNoMechanism(rctx, "source_named", "no_mechanism"),
      releaseNoMechanism(rctx, "registry_integrity", "no_mechanism"),
      releaseNoMechanism(rctx, "rubygems_mfa_required", "not_applicable"),
    );
  }

  const latestRecord = kept.find((k) => k.isLatest)?.record ?? null;
  const pkgCtx = {
    ecosystem: "packagist" as const,
    package: packageName,
    latestVersion: latestRecord?.version ?? null,
    latestPublishDate: latestRecord?.publishedAt ?? null,
  };

  const inactivity = evaluateInactivity(
    kept.map(({ record }) => ({
      publishedAt: record.publishedAt,
      traces: [pkgRes.field("package", "versions", record.version, "time").trace],
    })),
    asOf,
    pkgRes.field("package", "versions").trace,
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
      availability: "not_applicable",
      ruleId: "packagist.token_lockout.not_applicable",
      traces: [],
    }),
  );

  return out;
}
