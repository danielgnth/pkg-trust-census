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
import { namesRepositoryAndCommit } from "../../core/wire.ts";
import type { FieldTrace, SignalPoint, TrustLevel } from "../../types.ts";
import type { pypiProvenance, pypiSimpleIndex, PypiSimpleFile } from "./endpoints.ts";

export interface IndexedPypiFile {
  file: PypiSimpleFile;
  index: number;
}

export interface PypiVersionRecord {
  version: string;
  publishedAt: string | null;
  earliestFileIndex: number | null;
  prerelease: boolean;
  yanked: boolean;
  files: IndexedPypiFile[];
}

export function extractPypiSignals(args: {
  packageName: string;
  simple: Validated<typeof pypiSimpleIndex>;
  releases: readonly PypiVersionRecord[];
  kept: readonly KeptVersion<PypiVersionRecord>[];
  provenance: ReadonlyMap<string, Validated<typeof pypiProvenance>>;
  asOf: Date;
}): SignalPoint[] {
  const { packageName, simple, releases, kept, provenance, asOf } = args;
  const out: SignalPoint[] = [];

  for (const { record, isLatest, quarterAnchors } of kept) {
    const rctx: ReleaseContext = {
      ecosystem: "pypi",
      package: packageName,
      version: record.version,
      isLatest,
      quarterAnchors,
      publishedAt: record.publishedAt,
    };

    if (record.files.length === 0) {
      const verTrace = simple.field("versions").trace;
      out.push(
        releaseSignal(rctx, {
          signal: "trusted_publishing",
          value: "unknown",
          availability: "inferred",
          ruleId: "pypi.trusted_publishing.no_matched_files",
          traces: [verTrace],
        }),
        releaseSignal(rctx, {
          signal: "signed",
          value: "unknown",
          availability: "observable",
          ruleId: "pypi.signed.no_matched_files",
          traces: [verTrace],
        }),
        releaseSignal(rctx, {
          signal: "source_named",
          value: "unknown",
          availability: "observable",
          ruleId: "pypi.source_named.no_matched_files",
          details: {
            claimLevel: "unknown",
            hasSignedBundle: false,
            claimRead: null,
            repository: null,
            commit: null,
            workflow: null,
          },
          traces: [verTrace],
        }),
        releaseNoMechanism(rctx, "registry_integrity", "no_mechanism"),
        releaseNoMechanism(rctx, "rubygems_mfa_required", "not_applicable"),
      );
      continue;
    }

    const attestedFiles = record.files.filter((f) => Boolean(f.file.provenance));
    const firstAttested = attestedFiles[0];
    const witnessFile = firstAttested ?? record.files[0]!;
    const fileProvTrace = simple.field("files", witnessFile.index, "provenance").trace;
    const provRes = provenance.get(record.version);

    if (!firstAttested) {
      out.push(
        releaseSignal(rctx, {
          signal: "trusted_publishing",
          value: "unknown",
          availability: "inferred",
          ruleId: "pypi.trusted_publishing.from_pep740",
          traces: [fileProvTrace],
        }),
        releaseSignal(rctx, {
          signal: "signed",
          value: "false",
          availability: "observable",
          ruleId: "pypi.signed.pep740",
          details: { attestedFiles: 0, totalFiles: record.files.length },
          traces: [fileProvTrace],
        }),
        releaseSignal(rctx, {
          signal: "source_named",
          value: "false",
          availability: "observable",
          ruleId: "pypi.source_named.fulcio_cert",
          details: {
            claimLevel: "none",
            hasSignedBundle: false,
            claimRead: null,
            repository: null,
            commit: null,
            workflow: null,
          },
          traces: [fileProvTrace],
        }),
      );
    } else {
      const pubTraces: FieldTrace[] = [fileProvTrace];
      if (provRes?.ok) {
        pubTraces.push(provRes.field("attestation_bundles", 0, "publisher").trace);
      }
      out.push(
        releaseSignal(rctx, {
          signal: "trusted_publishing",
          value: "true",
          availability: "inferred",
          ruleId: "pypi.trusted_publishing.from_pep740",
          traces: pubTraces,
        }),
        releaseSignal(rctx, {
          signal: "signed",
          value: "true",
          availability: "observable",
          ruleId: "pypi.signed.pep740",
          details: { attestedFiles: attestedFiles.length, totalFiles: record.files.length },
          traces: [fileProvTrace],
        }),
      );

      if (!provRes?.ok) {
        out.push(
          releaseSignal(rctx, {
            signal: "source_named",
            value: "false",
            availability: "observable",
            ruleId: "pypi.source_named.fulcio_cert",
            details: {
              claimLevel: "signed",
              hasSignedBundle: true,
              claimRead: false,
              repository: null,
              commit: null,
              workflow: null,
            },
            traces: [fileProvTrace, ...(provRes ? [provRes.statusTrace()] : [])],
          }),
        );
      } else {
        const fulcio = provRes.decoded(
          "fulcio",
          "attestation_bundles",
          0,
          "attestations",
          0,
          "verification_material",
          "certificate",
        );
        const claim = fulcio.data;
        const named = namesRepositoryAndCommit(claim);
        out.push(
          releaseSignal(rctx, {
            signal: "source_named",
            value: named ? "true" : "false",
            availability: "observable",
            ruleId: "pypi.source_named.fulcio_cert",
            details: {
              claimLevel: named ? "source_named" : "signed",
              hasSignedBundle: true,
              claimRead: claim !== null,
              repository: claim?.repository ?? null,
              commit: claim?.commit ?? null,
              workflow: claim?.workflow ?? null,
            },
            traces:
              claim !== null
                ? [
                    fileProvTrace,
                    fulcio.trace("repository"),
                    fulcio.trace("commit"),
                    fulcio.trace("workflow"),
                  ]
                : [fileProvTrace, fulcio.rawTrace],
          }),
        );
      }
    }

    out.push(
      releaseNoMechanism(rctx, "registry_integrity", "no_mechanism"),
      releaseNoMechanism(rctx, "rubygems_mfa_required", "not_applicable"),
    );
  }

  const latestRecord = kept.find((k) => k.isLatest)?.record ?? null;
  const pkgCtx = {
    ecosystem: "pypi" as const,
    package: packageName,
    latestVersion: latestRecord?.version ?? null,
    latestPublishDate: latestRecord?.publishedAt ?? null,
  };

  // Activity context across kept releases
  const inactivity = evaluateInactivity(
    kept.map(({ record }) => ({
      publishedAt: record.publishedAt,
      traces: [
        record.earliestFileIndex !== null
          ? simple.field("files", record.earliestFileIndex, "upload-time").trace
          : simple.field("versions").trace,
      ],
    })),
    asOf,
    simple.field("versions").trace,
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
      availability: "no_mechanism",
      ruleId: "pypi.token_lockout.no_mechanism",
      traces: [],
    }),
  );

  // Trust downgrade across all non-yanked releases
  const trustReleases: TracedTrustRelease[] = releases
    .filter((r) => !r.yanked || r.version === latestRecord?.version)
    .map((r) => pypiTrustRelease(r, simple, provenance.get(r.version)));
  const history = evaluateTrustHistory(trustReleases, latestRecord?.version ?? null, asOf);
  if (history) {
    out.push(trustDowngradeSignal(pkgCtx, history, "all_releases"));
  }

  return out;
}

function pypiTrustRelease(
  r: PypiVersionRecord,
  simple: Validated<typeof pypiSimpleIndex>,
  prov: Validated<typeof pypiProvenance> | undefined,
): TracedTrustRelease {
  const att = r.files.find((f) => Boolean(f.file.provenance));
  const fallback = r.files[0];
  const fileTrace = fallback
    ? simple.field("files", (att ?? fallback).index, "provenance").trace
    : simple.field("versions").trace;

  if (!att) {
    return {
      version: r.version,
      publishedAt: r.publishedAt,
      prerelease: r.prerelease,
      evidence: "none",
      traces: [fileTrace],
    };
  }
  // PyPI accepts PEP 740 attestations only from Trusted Publishers, so a file with provenance was
  // trusted-published (the `trusted_publishing` rule reads the same field). An unreadable bundle
  // or a certificate naming no repository and commit is still that level, never `signed`, which
  // would rank it below its own earlier trusted-published releases (a false downgrade).
  if (!prov?.ok) {
    return {
      version: r.version,
      publishedAt: r.publishedAt,
      prerelease: r.prerelease,
      evidence: "trusted_publisher",
      traces: [fileTrace, ...(prov ? [prov.statusTrace()] : [])],
    };
  }
  const fulcio = prov.decoded(
    "fulcio",
    "attestation_bundles",
    0,
    "attestations",
    0,
    "verification_material",
    "certificate",
  );
  const evidence: TrustLevel = namesRepositoryAndCommit(fulcio.data)
    ? "trusted_publisher_source"
    : "trusted_publisher";
  return {
    version: r.version,
    publishedAt: r.publishedAt,
    prerelease: r.prerelease,
    evidence,
    traces: [fileTrace, fulcio.trace("repository"), fulcio.trace("commit")],
  };
}
