import semver from "semver";
import { binarySearchAnchors } from "../../core/combinators.ts";
import type { EndpointPort, Validated } from "../../core/endpoint.ts";
import { isSemverPrerelease, selectKeptVersions, type KeptVersion, keptVersionSummaries } from "../../core/versions.ts";
import type { Candidate, ExtractedPackage } from "../../types.ts";
import type { CollectContext, RegistryPlugin } from "../types.ts";
import { goLatest, goSumdbLookup, goVersionInfo, goVersionList } from "./endpoints.ts";
import { normalizeGoTime } from "./helpers.ts";
import { drawSource, rankTop } from "./sample.ts";
import { extractGoSignals, type GoVersionRecord } from "./signals.ts";

export interface GoBundle {
  versionList: Validated<typeof goVersionList>;
  latest: Validated<typeof goLatest>;
  kept: KeptVersion<GoVersionRecord>[];
  sumdb: Map<string, Validated<typeof goSumdbLookup>>;
}

export const goPlugin: RegistryPlugin<GoBundle> = {
  id: "go",
  label: "Go",
  rankFrame: "dependents",
  hasUpload: false,
  hasSigning: false,
  signalMeta: {
    trusted_publishing: { availability: "not_applicable", mandatory: false },
    signed: { availability: "no_mechanism", mandatory: false },
    source_named: { availability: "no_mechanism", mandatory: false },
    registry_integrity: { availability: "observable", mandatory: true, evidence: "sum.golang.org" },
    rubygems_mfa_required: { availability: "not_applicable", mandatory: false },
  },
  trustHistory: {
    scope: null,
    why: "one level only: modules carry no signature and no publisher identity",
  },
  launches: [],
  hosts: {
    "proxy.golang.org": { rps: 4, concurrency: 4 },
    "sum.golang.org": { rps: 4, concurrency: 4 },
    "index.golang.org": { rps: 2, concurrency: 2 },
  },

  rankTop,
  draw: drawSource,

  async collect(candidate: Candidate, port: EndpointPort, ctx: CollectContext): Promise<GoBundle> {
    const pctx = { ecosystem: "go" as const, package: candidate.name };
    const versionList = await port.read(goVersionList, { modulePath: candidate.name }, pctx);
    const latest = await port.read(goLatest, { modulePath: candidate.name }, pctx);
    if (!versionList.ok && !latest.ok) {
      throw new Error(
        `proxy.golang.org cannot serve "${candidate.name}" (HTTP ${versionList.httpStatus})`,
      );
    }

    const infos = new Map<string, Validated<typeof goVersionInfo>>();
    const infoOf = async (version: string) => {
      if (!infos.has(version)) {
        infos.set(
          version,
          await port.read(goVersionInfo, { modulePath: candidate.name, version }, pctx),
        );
      }
      return infos.get(version)!;
    };

    const tags = versionList.data?.tags ?? [];
    const stable = tags
      .filter((t) => semver.valid(t) && !isSemverPrerelease(t))
      .sort(semver.compare);
    const probed = await binarySearchAnchors(
      stable,
      async (v) => normalizeGoTime((await infoOf(v)).data?.Time),
      ctx.asOf,
    );

    const records: GoVersionRecord[] = [...probed].map(([version, publishedAt]) => ({
      version,
      publishedAt,
      prerelease: false, // `stable` holds release tags only
      infoRes: infos.get(version) ?? null,
    }));

    const hasDated = records.some((r) => r.publishedAt != null);
    const latestVersion =
      latest.data?.Version ?? (hasDated ? null : (stable.at(-1) ?? tags.at(-1) ?? null));
    if (latestVersion && !probed.has(latestVersion)) {
      if (latest.ok && latest.data) {
        records.push({
          version: latest.data.Version,
          publishedAt: normalizeGoTime(latest.data.Time),
          prerelease: isSemverPrerelease(latest.data.Version),
          infoRes: latest,
        });
      } else {
        const info = await infoOf(latestVersion);
        records.push({
          version: latestVersion,
          publishedAt: normalizeGoTime(info.data?.Time),
          prerelease: isSemverPrerelease(latestVersion),
          infoRes: info,
        });
      }
    }

    const kept = selectKeptVersions(records, latestVersion, ctx.asOf);
    const sumdb = new Map<string, Validated<typeof goSumdbLookup>>();
    for (const { record } of kept) {
      sumdb.set(
        record.version,
        await port.read(
          goSumdbLookup,
          { modulePath: candidate.name, version: record.version },
          pctx,
        ),
      );
    }

    return { versionList, latest, kept, sumdb };
  },

  extract(candidate: Candidate, bundle: GoBundle, ctx: CollectContext): ExtractedPackage {
    const latestRecord = bundle.kept.find((k) => k.isLatest)?.record ?? null;
    return {
      ecosystem: "go",
      name: candidate.name,
      latestVersion: latestRecord?.version ?? bundle.latest.data?.Version ?? null,
      latestPublishDate: latestRecord?.publishedAt ?? null,
      keptVersions: keptVersionSummaries(bundle.kept),
      signals: extractGoSignals({
        packageName: candidate.name,
        versionList: bundle.versionList,
        kept: bundle.kept,
        sumdb: bundle.sumdb,
        asOf: ctx.asOf,
      }),
    };
  },
};
