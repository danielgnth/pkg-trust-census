import type { EndpointPort, Validated } from "../../core/endpoint.ts";
import { selectKeptVersions, type KeptVersion, type VersionLike, keptVersionSummaries } from "../../core/versions.ts";
import type { Candidate, ExtractedPackage } from "../../types.ts";
import type { CollectContext, RegistryPlugin } from "../types.ts";
import { packagistPackage } from "./endpoints.ts";
import { toPackagistVersionRecords } from "./helpers.ts";
import { drawSource, rankTop } from "./sample.ts";
import { extractPackagistSignals } from "./signals.ts";

export interface PackagistBundle {
  pkgRes: Validated<typeof packagistPackage>;
  kept: KeptVersion<VersionLike>[];
}

export const packagistPlugin: RegistryPlugin<PackagistBundle> = {
  id: "packagist",
  label: "Packagist",
  rankFrame: "downloads",
  hasUpload: false,
  hasSigning: false,
  signalMeta: {
    trusted_publishing: { availability: "not_applicable", mandatory: false },
    signed: { availability: "no_mechanism", mandatory: false },
    source_named: { availability: "no_mechanism", mandatory: false },
    registry_integrity: { availability: "no_mechanism", mandatory: false },
    rubygems_mfa_required: { availability: "not_applicable", mandatory: false },
  },
  trustHistory: {
    scope: null,
    why: "one level only: nothing is signed and nothing is uploaded",
  },
  launches: [],
  hosts: {
    "packagist.org": { rps: 2, concurrency: 2 },
    "repo.packagist.org": { rps: 4, concurrency: 4 },
  },

  rankTop,
  draw: drawSource,

  async collect(
    candidate: Candidate,
    port: EndpointPort,
    ctx: CollectContext,
  ): Promise<PackagistBundle> {
    const pkgRes = await port.read(
      packagistPackage,
      { package: candidate.name },
      { ecosystem: "packagist", package: candidate.name },
    );
    if (!pkgRes.data?.package) {
      throw new Error(
        `Packagist has no package "${candidate.name}" (HTTP ${pkgRes.httpStatus})`,
      );
    }

    const records = toPackagistVersionRecords(pkgRes.data.package.versions);
    const kept = selectKeptVersions(records, null, ctx.asOf);
    return { pkgRes, kept };
  },

  extract(candidate: Candidate, bundle: PackagistBundle, ctx: CollectContext): ExtractedPackage {
    const latest = bundle.kept.find((k) => k.isLatest)?.record ?? null;
    return {
      ecosystem: "packagist",
      name: candidate.name,
      latestVersion: latest?.version ?? null,
      latestPublishDate: latest?.publishedAt ?? null,
      keptVersions: keptVersionSummaries(bundle.kept),
      signals: extractPackagistSignals({
        packageName: candidate.name,
        pkgRes: bundle.pkgRes,
        kept: bundle.kept,
        asOf: ctx.asOf,
      }),
    };
  },
};
