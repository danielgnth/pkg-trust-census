import type { EndpointPort, Validated } from "../../core/endpoint.ts";
import { selectKeptVersions, type KeptVersion, keptVersionSummaries } from "../../core/versions.ts";
import type { Candidate, ExtractedPackage } from "../../types.ts";
import type { CollectContext, RegistryPlugin } from "../types.ts";
import {
  rubygemsAttestations,
  rubygemsGemInfo,
  rubygemsVersionPage,
  rubygemsVersions,
} from "./endpoints.ts";
import {
  groupRubygemsBuilds,
  RUBYGEMS_ATTESTATIONS_SINCE,
  rubygemsPlatformSuffix,
} from "./helpers.ts";
import { drawSource, rankTop } from "./sample.ts";
import { extractRubygemsSignals, type GemVersionRecord } from "./signals.ts";

export interface RubygemsBundle {
  versionsRes: Validated<typeof rubygemsVersions>;
  gemInfo: Validated<typeof rubygemsGemInfo>;
  records: GemVersionRecord[];
  kept: KeptVersion<GemVersionRecord>[];
  attestations: Map<string, Validated<typeof rubygemsAttestations>>;
  pages: Map<string, Validated<typeof rubygemsVersionPage>>;
}

export const rubygemsPlugin: RegistryPlugin<RubygemsBundle> = {
  id: "rubygems",
  label: "RubyGems",
  rankFrame: "downloads",
  hasUpload: true,
  hasSigning: true,
  signalMeta: {
    trusted_publishing: { availability: "inferred", mandatory: false },
    signed: { availability: "inferred", mandatory: false },
    source_named: { availability: "inferred", mandatory: false },
    registry_integrity: { availability: "no_mechanism", mandatory: false },
    rubygems_mfa_required: { availability: "observable", mandatory: false, evidence: "rubygems_mfa_required" },
  },
  trustHistory: { scope: "all releases", detailScope: "all_releases" },
  launches: [
    { mechanism: "trusted_publishing", date: "2023-12-14" },
    {
      mechanism: "signed_claim",
      date: "2024-12-01",
      note: "Month of the RubyGems release adding `gem push --attestation`.",
    },
    { mechanism: "source_named", date: "2024-12-01", note: "As for signed." },
  ],
  hosts: {
    "rubygems.org": { rps: 2, concurrency: 2 },
    "s3-us-west-2.amazonaws.com": { rps: 1, concurrency: 1 },
  },
  depsdev: { system: "RUBYGEMS", attestationSignal: "signed", compareSigstore: true },

  rankTop,
  draw: drawSource,

  async collect(
    candidate: Candidate,
    port: EndpointPort,
    ctx: CollectContext,
  ): Promise<RubygemsBundle> {
    const pctx = { ecosystem: "rubygems" as const, package: candidate.name };
    const versionsRes = await port.read(rubygemsVersions, { gem: candidate.name }, pctx);
    const gemInfo = await port.read(rubygemsGemInfo, { gem: candidate.name }, pctx);
    if (!versionsRes.data) {
      throw new Error(
        `RubyGems has no gem "${candidate.name}" (HTTP ${versionsRes.httpStatus})`,
      );
    }

    const records = groupRubygemsBuilds(versionsRes.data);
    const kept = selectKeptVersions(records, gemInfo.data?.version ?? null, ctx.asOf);
    const since = Date.parse(RUBYGEMS_ATTESTATIONS_SINCE);
    const history = records.filter((r) => {
      const t = r.publishedAt ? Date.parse(r.publishedAt) : NaN;
      return t >= since && t <= ctx.asOf.getTime();
    });

    const attestations = new Map<string, Validated<typeof rubygemsAttestations>>();
    for (const record of [...kept.map((k) => k.record), ...history]) {
      if (attestations.has(record.version)) continue;
      attestations.set(
        record.version,
        await port.read(
          rubygemsAttestations,
          {
            gem: candidate.name,
            version: record.version,
            platformSuffix: rubygemsPlatformSuffix(record),
          },
          pctx,
        ),
      );
    }

    const pages = new Map<string, Validated<typeof rubygemsVersionPage>>();
    for (const { record } of kept) {
      pages.set(
        record.version,
        await port.read(
          rubygemsVersionPage,
          {
            gem: candidate.name,
            version: record.version,
            platformSuffix: rubygemsPlatformSuffix(record),
          },
          pctx,
        ),
      );
    }

    return { versionsRes, gemInfo, records, kept, attestations, pages };
  },

  extract(candidate: Candidate, bundle: RubygemsBundle, ctx: CollectContext): ExtractedPackage {
    const latest = bundle.kept.find((k) => k.isLatest)?.record ?? null;
    return {
      ecosystem: "rubygems",
      name: candidate.name,
      latestVersion: latest?.version ?? bundle.gemInfo.data?.version ?? null,
      latestPublishDate: latest?.publishedAt ?? null,
      keptVersions: keptVersionSummaries(bundle.kept),
      signals: extractRubygemsSignals({
        packageName: candidate.name,
        versionsRes: bundle.versionsRes,
        records: bundle.records,
        kept: bundle.kept,
        attestations: bundle.attestations,
        pages: bundle.pages,
        asOf: ctx.asOf,
      }),
    };
  },
};
