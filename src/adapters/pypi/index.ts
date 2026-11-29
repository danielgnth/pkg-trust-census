import type { EndpointPort, Validated } from "../../core/endpoint.ts";
import { selectKeptVersions, type KeptVersion, keptVersionSummaries } from "../../core/versions.ts";
import type { Candidate, ExtractedPackage } from "../../types.ts";
import type { CollectContext, RegistryPlugin } from "../types.ts";
import { pypiProjectJson, pypiProvenance, pypiSimpleIndex } from "./endpoints.ts";
import { groupPypiVersions } from "./helpers.ts";
import { drawSource, rankTop } from "./sample.ts";
import { extractPypiSignals, type PypiVersionRecord } from "./signals.ts";

export interface PypiBundle {
  simple: Validated<typeof pypiSimpleIndex>;
  project: Validated<typeof pypiProjectJson>;
  releases: PypiVersionRecord[];
  kept: KeptVersion<PypiVersionRecord>[];
  provenance: Map<string, Validated<typeof pypiProvenance>>;
}

export const pypiPlugin: RegistryPlugin<PypiBundle> = {
  id: "pypi",
  label: "PyPI",
  rankFrame: "downloads",
  hasUpload: true,
  hasSigning: true,
  signalMeta: {
    trusted_publishing: { availability: "inferred", mandatory: false },
    signed: { availability: "observable", mandatory: false },
    source_named: { availability: "observable", mandatory: false },
    registry_integrity: { availability: "no_mechanism", mandatory: false },
    rubygems_mfa_required: { availability: "not_applicable", mandatory: false },
  },
  trustHistory: { scope: "all releases", detailScope: "all_releases" },
  launches: [
    {
      mechanism: "trusted_publishing",
      date: "2024-11-14",
      note: "Trusted publishing launched 2023-04-20, but is observable publicly only via PEP 740 attestations (GA 2024-11-14).",
    },
    { mechanism: "signed_claim", date: "2024-11-14" },
    { mechanism: "source_named", date: "2024-11-14" },
  ],
  hosts: {
    "pypi.org": { rps: 5, concurrency: 5 },
    "raw.githubusercontent.com": { rps: 4, concurrency: 4 },
  },
  depsdev: { system: "PYPI", attestationSignal: "signed", compareSigstore: true },

  rankTop,
  draw: drawSource,

  async collect(candidate: Candidate, port: EndpointPort, ctx: CollectContext): Promise<PypiBundle> {
    const pctx = { ecosystem: "pypi" as const, package: candidate.name };
    const simple = await port.read(pypiSimpleIndex, { package: candidate.name }, pctx);
    const project = await port.read(pypiProjectJson, { package: candidate.name }, pctx);
    if (!simple.data) {
      throw new Error(`PyPI has no project "${candidate.name}" (HTTP ${simple.httpStatus})`);
    }

    const releases = groupPypiVersions(candidate.name, simple.data);
    const kept = selectKeptVersions(releases, project.data?.info?.version ?? null, ctx.asOf);
    const history = releases.filter(
      (r) => !r.yanked && r.publishedAt && Date.parse(r.publishedAt) <= ctx.asOf.getTime(),
    );

    const provenance = new Map<string, Validated<typeof pypiProvenance>>();
    for (const record of [...kept.map((k) => k.record), ...history]) {
      if (provenance.has(record.version)) continue;
      const url = record.files.find((f) => f.file.provenance)?.file.provenance;
      if (url) {
        provenance.set(record.version, await port.read(pypiProvenance, { url }, pctx));
      }
    }

    return { simple, project, releases, kept, provenance };
  },

  extract(candidate: Candidate, bundle: PypiBundle, ctx: CollectContext): ExtractedPackage {
    const latestRecord = bundle.kept.find((k) => k.isLatest)?.record ?? null;
    return {
      ecosystem: "pypi",
      name: candidate.name,
      latestVersion: latestRecord?.version ?? bundle.project.data?.info?.version ?? null,
      latestPublishDate: latestRecord?.publishedAt ?? null,
      keptVersions: keptVersionSummaries(bundle.kept),
      signals: extractPypiSignals({
        packageName: candidate.name,
        simple: bundle.simple,
        releases: bundle.releases,
        kept: bundle.kept,
        provenance: bundle.provenance,
        asOf: ctx.asOf,
      }),
    };
  },
};
