import { paginate } from "../../core/combinators.ts";
import type { EndpointPort, Validated } from "../../core/endpoint.ts";
import { quarterBoundaries, selectKeptVersions, type KeptVersion, keptVersionSummaries } from "../../core/versions.ts";
import type { Candidate, ExtractedPackage } from "../../types.ts";
import type { CollectContext, RegistryPlugin } from "../types.ts";
import { cratesCrateInfo, cratesVersionsPage } from "./endpoints.ts";
import {
  CRATES_VERSIONS_INITIAL_QUERY,
  flattenCrateVersionPages,
  hasStableCrateReleaseAtOrBefore,
} from "./helpers.ts";
import { drawSource, rankTop } from "./sample.ts";
import { extractCratesSignals, type CrateVersionRecord } from "./signals.ts";

export interface CratesBundle {
  records: CrateVersionRecord[];
  kept: KeptVersion<CrateVersionRecord>[];
  crateInfo: Validated<typeof cratesCrateInfo>;
}

export const cratesPlugin: RegistryPlugin<CratesBundle> = {
  id: "crates",
  label: "crates.io",
  rankFrame: "downloads",
  hasUpload: true,
  hasSigning: false,
  signalMeta: {
    trusted_publishing: { availability: "observable", mandatory: false },
    signed: { availability: "no_mechanism", mandatory: false },
    source_named: { availability: "no_mechanism", mandatory: false },
    registry_integrity: { availability: "no_mechanism", mandatory: false },
    rubygems_mfa_required: { availability: "not_applicable", mandatory: false },
  },
  trustHistory: { scope: "all releases", detailScope: "all_releases" },
  launches: [
    { mechanism: "trusted_publishing", date: "2025-07-11" },
    { mechanism: "token_lockout", date: "2026-01-21" },
  ],
  hosts: {
    "crates.io": { rps: 1, concurrency: 1 },
    "static.crates.io": { rps: 1, concurrency: 1 },
  },

  rankTop,
  draw: drawSource,

  async collect(candidate: Candidate, port: EndpointPort, ctx: CollectContext): Promise<CratesBundle> {
    const pctx = { ecosystem: "crates" as const, package: candidate.name };
    const firstBoundary = quarterBoundaries(ctx.asOf)[0]?.at.getTime() ?? ctx.asOf.getTime();

    const pages = await paginate({
      port,
      endpoint: cratesVersionsPage,
      initialParams: { crate: candidate.name, query: CRATES_VERSIONS_INITIAL_QUERY },
      ctx: pctx,
      stopWhen: (page) => hasStableCrateReleaseAtOrBefore(page.data?.versions, firstBoundary),
      nextParams: (page) => {
        const next = page.data?.meta?.next_page;
        return next ? { crate: candidate.name, query: next } : null;
      },
    });

    if (!pages[0]?.ok) {
      throw new Error(
        `crates.io has no crate "${candidate.name}" (HTTP ${pages[0]?.httpStatus ?? 0})`,
      );
    }

    const records = flattenCrateVersionPages(pages);
    const crateInfo = await port.read(cratesCrateInfo, { crate: candidate.name }, pctx);
    const kept = selectKeptVersions(
      records,
      crateInfo.data?.crate?.default_version ?? null,
      ctx.asOf,
    );
    return { records, kept, crateInfo };
  },

  extract(candidate: Candidate, bundle: CratesBundle, ctx: CollectContext): ExtractedPackage {
    const latest = bundle.kept.find((k) => k.isLatest)?.record ?? null;
    return {
      ecosystem: "crates",
      name: candidate.name,
      latestVersion: latest?.version ?? bundle.crateInfo.data?.crate?.default_version ?? null,
      latestPublishDate: latest?.publishedAt ?? null,
      keptVersions: keptVersionSummaries(bundle.kept),
      signals: extractCratesSignals({
        packageName: candidate.name,
        records: bundle.records,
        kept: bundle.kept,
        crateInfo: bundle.crateInfo,
        asOf: ctx.asOf,
      }),
    };
  },
};
