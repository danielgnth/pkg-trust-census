import type { EndpointPort, Validated } from "../../core/endpoint.ts";
import {
  isSemverPrerelease,
  selectKeptVersions,
  type KeptVersion,
  type VersionLike,
  keptVersionSummaries,
} from "../../core/versions.ts";
import type { Candidate, ExtractedPackage } from "../../types.ts";
import type { CollectContext, RegistryPlugin } from "../types.ts";
import { npmAttestations, npmPackument } from "./endpoints.ts";
import { DEPSDEV_SYSTEM, isNpmSecurityPlaceholder, npmNoReleaseReason } from "./helpers.ts";
import { drawSource, rankTop } from "./sample.ts";
import { extractNpmSignals } from "./signals.ts";

export interface NpmBundle {
  packument: Validated<typeof npmPackument>;
  kept: KeptVersion<VersionLike>[];
  attestations: Map<string, Validated<typeof npmAttestations>>;
  /** Why the package has no real release (removed, or never published), or null. */
  noRelease: string | null;
}

export const npmPlugin: RegistryPlugin<NpmBundle> = {
  id: "npm",
  label: "npm",
  rankFrame: "downloads",
  hasUpload: true,
  hasSigning: true,
  signalMeta: {
    trusted_publishing: { availability: "observable", mandatory: false },
    signed: { availability: "observable", mandatory: false },
    source_named: { availability: "observable", mandatory: false },
    registry_integrity: { availability: "observable", mandatory: true, evidence: "dist.signatures" },
    rubygems_mfa_required: { availability: "not_applicable", mandatory: false },
  },
  trustHistory: { scope: "all releases", detailScope: "all_releases" },
  launches: [
    { mechanism: "trusted_publishing", date: "2025-07-31" },
    {
      mechanism: "signed_claim",
      date: "2023-09-26",
      note: "General availability of provenance; public beta began April 2023.",
    },
    {
      mechanism: "source_named",
      date: "2023-09-26",
      note: "npm accepts provenance only as an SLSA statement naming the source.",
    },
  ],
  hosts: {
    "registry.npmjs.org": { rps: 5, concurrency: 5 },
    "api.npmjs.org": { rps: 1, concurrency: 1 },
  },
  depsdev: { system: DEPSDEV_SYSTEM, attestationSignal: "signed", compareSigstore: true },

  rankTop,
  draw: drawSource,

  async collect(candidate: Candidate, port: EndpointPort, ctx: CollectContext): Promise<NpmBundle> {
    const pctx = { ecosystem: "npm" as const, package: candidate.name };
    const packument = await port.read(npmPackument, { package: candidate.name }, pctx);
    if (!packument.data?.versions) {
      throw new Error(`npm has no package "${candidate.name}" (HTTP ${packument.httpStatus})`);
    }

    const allVersions = Object.keys(packument.data.versions);
    // `[].every(...)` is true, so an empty version map is told apart from a removed package.
    const noRelease = npmNoReleaseReason(allVersions);
    const timeMap = packument.data.time ?? {};
    const records: VersionLike[] = allVersions
      .filter((v) => !isNpmSecurityPlaceholder(v))
      .map((version) => {
        const rawTime = timeMap[version];
        return {
          version,
          publishedAt: typeof rawTime === "string" ? rawTime : null,
          prerelease: isSemverPrerelease(version),
        };
      });

    const preferredLatest = packument.data["dist-tags"]?.latest ?? null;
    const kept = selectKeptVersions(records, preferredLatest, ctx.asOf);
    const attestations = new Map<string, Validated<typeof npmAttestations>>();
    for (const { record } of kept) {
      const url = packument.data.versions[record.version]?.dist?.attestations?.url;
      if (url) {
        attestations.set(record.version, await port.read(npmAttestations, { url }, pctx));
      }
    }

    return { packument, kept, attestations, noRelease };
  },

  extract(candidate: Candidate, bundle: NpmBundle, ctx: CollectContext): ExtractedPackage {
    if (bundle.noRelease) {
      return {
        ecosystem: "npm",
        name: candidate.name,
        latestVersion: null,
        latestPublishDate: null,
        notPackage: bundle.noRelease,
        keptVersions: [],
        signals: [],
      };
    }

    const latest = bundle.kept.find((k) => k.isLatest)?.record ?? null;
    const fallbackTag = bundle.packument.data?.["dist-tags"]?.latest ?? null;
    const latestVersion =
      latest?.version ??
      (fallbackTag && !isNpmSecurityPlaceholder(fallbackTag) ? fallbackTag : null);

    return {
      ecosystem: "npm",
      name: candidate.name,
      latestVersion,
      latestPublishDate: latest?.publishedAt ?? null,
      keptVersions: keptVersionSummaries(bundle.kept),
      signals: extractNpmSignals({
        packageName: candidate.name,
        packument: bundle.packument,
        kept: bundle.kept,
        attestations: bundle.attestations,
        asOf: ctx.asOf,
      }),
    };
  },
};
