/** The verifier's inputs and its machine-checkable certificate (`verification.json`). */

import type { EcosystemId, PackageRecord, SignalPoint } from "../../types.ts";

/** One endpoint entry of `endpoints.schema.json`, as the verifier reads it. */
export interface ExportedEndpointEntry {
  kind: "http" | "bigquery";
  method?: string;
  wireFormat?: "json" | "head-headers" | "xml" | "html" | "text";
  acceptStatuses?: number[];
  jsonSchema?: Record<string, unknown>;
  decoders?: Record<string, { jsonSchema: Record<string, unknown> }>;
}

export interface DepsdevComparisonRow {
  ecosystem: EcosystemId;
  releasesChecked: number;
  oursAttested: number;
  depsdevAttested: number;
  depsdevVerified: number;
  depsdevRepoAndCommit: number;
  agreedBoth: number;
  oursOnly: number;
  depsdevOnly: number;
  notInDepsdev: number;
}

export interface VerificationReport {
  snapshotId: string;
  verifiedAt: string;
  passed: boolean;
  totalErrors: number;
  counts: {
    packages: number;
    signals: number;
    signalsReDerived: number;
    fieldTraces: number;
    uniqueResponsesVerified: number;
    schemasValidated: number;
    decodedPayloadsValidated: number;
    matrixCellsVerified: number;
    seriesPointsVerified: number;
  };
  depsdev?: DepsdevCheck;
  errors: string[];
}

export interface DepsdevCheck {
  rows: DepsdevComparisonRow[];
  disagreements: string[];
}

/**
 * Optional external cross-check run over the verified inputs (`verify --depsdev`). It is
 * passed in by the caller (`depsdev-oracle.ts`) so this module never imports the
 * HTTP client, providers, or `core/`.
 */
export type ExternalOracle = (
  packages: readonly PackageRecord[],
  signals: readonly SignalPoint[],
) => Promise<DepsdevCheck>;
