/**
 * Flat-file layout under `data/` (root: `PKG_TRUST_DATA_DIR`, default `data`). Every step
 * reads and writes through these paths, so the layout is defined in one place.
 */

import { join } from "node:path";
import { dataDir } from "../../http/cache.ts";
import type { EcosystemId, SampleLayer } from "../../types.ts";

export const snapshotsDir = (): string => join(dataDir(), "snapshots");
export const snapshotConfigPath = (id: string): string => join(snapshotsDir(), `${id}.json`);

export const rankingsDir = (): string => join(dataDir(), "rankings");
export const rankingPath = (ecosystem: EcosystemId, id: string, layer: SampleLayer): string =>
  join(rankingsDir(), `${ecosystem}_${id}${layer === "top" ? "" : `_${layer}`}.json`);

/** Name lists, dumps, and draw journals for the random layer. */
export const namesDir = (id: string): string => join(dataDir(), "names", id);
export const drawJournalPath = (id: string, ecosystem: EcosystemId): string =>
  join(namesDir(id), `${ecosystem}-draw.jsonl`);

/** Per-snapshot results; output file names below are relative to it. */
export const outDir = (id: string): string => join(dataDir(), "out", id);

export const OUT = {
  endpointsSchema: "endpoints.schema.json",
  packagesJsonl: "packages.jsonl",
  signalsJsonlGz: "signals.jsonl.gz",
  fetchErrors: "fetch-errors.json",
  aggregate: "aggregate.json",
  verification: "verification.json",
} as const;

export const outPath = (id: string, file: string): string => join(outDir(id), file);
export const endpointsSchemaPath = (id: string): string => outPath(id, OUT.endpointsSchema);
export const packagesJsonlPath = (id: string): string => outPath(id, OUT.packagesJsonl);
export const signalsJsonlGzPath = (id: string): string => outPath(id, OUT.signalsJsonlGz);
export const fetchErrorsPath = (id: string): string => outPath(id, OUT.fetchErrors);
export const aggregatePath = (id: string): string => outPath(id, OUT.aggregate);
export const verificationPath = (id: string): string => outPath(id, OUT.verification);
