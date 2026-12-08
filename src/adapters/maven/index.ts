import { binarySearchAnchors } from "../../core/combinators.ts";
import type { EndpointPort, Validated } from "../../core/endpoint.ts";
import { selectKeptVersions, type KeptVersion, keptVersionSummaries } from "../../core/versions.ts";
import type { Candidate, ExtractedPackage } from "../../types.ts";
import type { CollectContext, RegistryPlugin } from "../types.ts";
import {
  mavenDirListing,
  mavenJarAscHead,
  mavenJarSlsaHead,
  mavenMetadataXml,
  mavenPomAscHead,
  mavenPomHead,
  mavenPomSigstore,
} from "./endpoints.ts";
import { DEPSDEV_SYSTEM, deployOrder, isMavenPrerelease, latestMavenCandidate } from "./helpers.ts";
import { drawSource, rankTop } from "./sample.ts";
import {
  extractMavenSignals,
  type MavenVersionProbe,
  type MavenVersionRecord,
} from "./signals.ts";

export interface MavenBundle {
  metadataXml: Validated<typeof mavenMetadataXml>;
  kept: KeptVersion<MavenVersionRecord>[];
  probes: Map<string, MavenVersionProbe>;
}

export const mavenPlugin: RegistryPlugin<MavenBundle> = {
  id: "maven",
  label: "Maven Central",
  rankFrame: "dependents",
  hasUpload: true,
  hasSigning: true,
  signalMeta: {
    trusted_publishing: { availability: "no_mechanism", mandatory: false },
    signed: { availability: "observable", mandatory: true },
    source_named: { availability: "observable", mandatory: false },
    registry_integrity: { availability: "no_mechanism", mandatory: false },
    rubygems_mfa_required: { availability: "not_applicable", mandatory: false },
  },
  trustHistory: { scope: "stored releases", detailScope: "stored_releases" },
  launches: [
    {
      mechanism: "signed_claim",
      date: null,
      note: "PGP signatures mandatory since before the backfill (not retroactive).",
    },
    {
      mechanism: "source_named",
      date: "2025-01-28",
      note: "Central Portal validation of Sigstore bundles.",
    },
  ],
  hosts: {
    "repo1.maven.org": { rps: 2, concurrency: 2 },
  },
  depsdev: { system: DEPSDEV_SYSTEM, attestationSignal: "source_named", compareSigstore: false },

  rankTop,
  draw: drawSource,

  async collect(
    candidate: Candidate,
    port: EndpointPort,
    ctx: CollectContext,
  ): Promise<MavenBundle> {
    const pctx = { ecosystem: "maven" as const, package: candidate.name };
    const metadataXml = await port.read(
      mavenMetadataXml,
      { coordinates: candidate.name },
      pctx,
    );
    if (!metadataXml.ok || !metadataXml.data) {
      throw new Error(
        `Maven Central has no "${candidate.name}" (HTTP ${metadataXml.httpStatus})`,
      );
    }

    const dirListing = await port.read(mavenDirListing, { coordinates: candidate.name }, pctx);
    const listed = metadataXml.data.versions;
    const ordered = deployOrder(listed, dirListing.ok ? dirListing.data!.entries : null);

    const pomHeads = new Map<string, Validated<typeof mavenPomHead>>();
    const dateOf = async (version: string): Promise<string | null> => {
      let head = pomHeads.get(version);
      if (!head) {
        head = await port.read(
          mavenPomHead,
          { coordinates: candidate.name, version },
          pctx,
        );
        pomHeads.set(version, head);
      }
      if (!head.ok) return null;
      const lm = head.data?.["last-modified"];
      return lm && Number.isFinite(Date.parse(lm)) ? new Date(lm).toISOString() : null;
    };

    const stable = ordered.filter((v) => !isMavenPrerelease(v));
    const probed = await binarySearchAnchors(stable, dateOf, ctx.asOf);
    const latest =
      (await latestMavenCandidate(
        stable,
        listed.filter((v) => !isMavenPrerelease(v)),
        dateOf,
      )) ?? metadataXml.data.release;
    if (latest && !probed.has(latest)) {
      probed.set(latest, await dateOf(latest));
    }

    const records: MavenVersionRecord[] = [...probed].map(([version, publishedAt]) => ({
      version,
      publishedAt,
      prerelease: isMavenPrerelease(version),
      pomHead: pomHeads.get(version) ?? null,
    }));
    const kept = selectKeptVersions(records, latest, ctx.asOf);

    const probes = new Map<string, MavenVersionProbe>();
    for (const { record } of kept) {
      const params = { coordinates: candidate.name, version: record.version };
      const pomAsc = await port.read(mavenPomAscHead, params, pctx);
      const pomSigstore = await port.read(mavenPomSigstore, params, pctx);
      // Conditional fallback: `.jar.asc` was only fetched when neither POM signature was HTTP 200.
      const jarAsc =
        !pomAsc.ok && !pomSigstore.ok ? await port.read(mavenJarAscHead, params, pctx) : null;
      const jarSlsa = await port.read(mavenJarSlsaHead, params, pctx);
      probes.set(record.version, { pomAsc, pomSigstore, jarAsc, jarSlsa });
    }

    return { metadataXml, kept, probes };
  },

  extract(candidate: Candidate, bundle: MavenBundle, ctx: CollectContext): ExtractedPackage {
    const latestRecord = bundle.kept.find((k) => k.isLatest)?.record ?? null;
    return {
      ecosystem: "maven",
      name: candidate.name,
      latestVersion: latestRecord?.version ?? null,
      latestPublishDate: latestRecord?.publishedAt ?? null,
      keptVersions: keptVersionSummaries(bundle.kept),
      signals: extractMavenSignals({
        packageName: candidate.name,
        metadataXml: bundle.metadataXml,
        kept: bundle.kept,
        probes: bundle.probes,
        asOf: ctx.asOf,
      }),
    };
  },
};
