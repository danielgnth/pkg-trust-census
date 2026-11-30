/**
 * Root of every flat file the pipeline reads and writes (`PKG_TRUST_DATA_DIR`, default `data`).
 * Dependency-free so the HTTP cache, the pipeline steps, the verifier, and providers can all
 * resolve paths without importing each other.
 *
 * Resolved per call rather than at module load: capturing the environment once means the
 * first importer wins, which silently pointed separate test files at a shared directory.
 */

import { join } from "node:path";

export function dataDir(): string {
  return process.env.PKG_TRUST_DATA_DIR ?? "data";
}

/** A snapshot's response cache folder; without an id, the shared cache root (tests). */
export function snapshotCacheDir(snapshotId?: string): string {
  return snapshotId ? join(dataDir(), "cache", snapshotId) : join(dataDir(), "cache");
}

/** A cache folder's integrity manifest. */
export const manifestPathIn = (cacheDir: string): string => join(cacheDir, "manifest.jsonl");
