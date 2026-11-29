import {
  packageSignal,
  releaseNoMechanism,
  releaseSignal,
  type ReleaseContext,
} from "../../core/combinators.ts";
import type { Validated } from "../../core/endpoint.ts";
import { evaluateInactivity } from "../../core/stats.ts";
import type { KeptVersion } from "../../core/versions.ts";
import type { SignalPoint } from "../../types.ts";
import type {
  goLatest,
  goSumdbLookup,
  goVersionInfo,
  goVersionList,
} from "./endpoints.ts";

export interface GoVersionRecord {
  version: string;
  publishedAt: string | null;
  /** SemVer pre-release, pseudo-versions included: never a quarter anchor (methodology §2). */
  prerelease: boolean;
  infoRes: Validated<typeof goVersionInfo> | Validated<typeof goLatest> | null;
}

export function extractGoSignals(args: {
  packageName: string;
  versionList: Validated<typeof goVersionList>;
  kept: readonly KeptVersion<GoVersionRecord>[];
  sumdb: ReadonlyMap<string, Validated<typeof goSumdbLookup>>;
  asOf: Date;
}): SignalPoint[] {
  const { packageName, versionList, kept, sumdb, asOf } = args;
  const out: SignalPoint[] = [];

  for (const { record, isLatest, quarterAnchors } of kept) {
    const rctx: ReleaseContext = {
      ecosystem: "go",
      package: packageName,
      version: record.version,
      isLatest,
      quarterAnchors,
      publishedAt: record.publishedAt,
    };

    const lookup = sumdb.get(record.version)!;
    out.push(
      releaseNoMechanism(rctx, "trusted_publishing", "not_applicable"),
      releaseNoMechanism(rctx, "signed", "no_mechanism"),
      releaseNoMechanism(rctx, "source_named", "no_mechanism"),
      releaseSignal(rctx, {
        signal: "registry_integrity",
        value: lookup.ok ? "true" : "false",
        availability: "observable",
        mandatory: true,
        traces: lookup.ok
          ? [lookup.statusTrace(), lookup.field("treeRecord").trace]
          : [lookup.statusTrace()],
      }),
      releaseNoMechanism(rctx, "rubygems_mfa_required", "not_applicable"),
    );
  }

  const latestRecord = kept.find((k) => k.isLatest)?.record ?? null;
  const pkgCtx = {
    ecosystem: "go" as const,
    package: packageName,
    latestVersion: latestRecord?.version ?? null,
    latestPublishDate: latestRecord?.publishedAt ?? null,
  };

  const inactivity = evaluateInactivity(
    kept.map(({ record }) => ({
      publishedAt: record.publishedAt,
      traces: [
        record.infoRes
          ? record.infoRes.ok
            ? record.infoRes.field("Time").trace
            : record.infoRes.statusTrace()
          : versionList.statusTrace(),
      ],
    })),
    asOf,
    versionList.statusTrace(),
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
      ruleId: "go.token_lockout.not_applicable",
      traces: [],
    }),
  );

  return out;
}
