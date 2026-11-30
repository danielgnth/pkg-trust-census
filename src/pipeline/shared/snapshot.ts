/**
 * Snapshot configuration (`data/snapshots/<id>.json`): the `asOf` instant, seed, and sample
 * sizes every step of one run shares.
 */

import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { ECOSYSTEMS, type SampleLayer, type SnapshotConfig } from "../../types.ts";
import { readJson, readJsonIfExists, writeJson } from "./files.ts";
import { snapshotConfigPath, snapshotsDir } from "./paths.ts";

/**
 * A snapshot id names folders and files under `data/`, so it is one plain path segment: letters,
 * digits, `.`, `_`, `-`, never `..` (a `--snapshot ../x` would read and delete outside `data/`).
 */
export function assertSnapshotId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) || id.includes("..")) {
    throw new Error(`invalid snapshot id ${JSON.stringify(id)} (expected e.g. 20261025-1832Z)`);
  }
  return id;
}

export function newSnapshotId(now: Date = new Date()): string {
  return now.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-") + "Z";
}

export function loadSnapshot(snapshotId: string): Promise<SnapshotConfig> {
  const path = snapshotConfigPath(snapshotId);
  return readJson<SnapshotConfig>(path, `no snapshot config at ${path} — run \`rank\` first`);
}

/** The snapshot's config, or null when `rank` has not created it yet. */
export function findSnapshot(snapshotId: string): Promise<SnapshotConfig | null> {
  return readJsonIfExists<SnapshotConfig>(snapshotConfigPath(snapshotId));
}

/** New snapshots rank this many top packages unless `--n` says otherwise. */
export const DEFAULT_TOP_N = 50;

/**
 * The sample size for one layer: the explicit flag value, else the size the snapshot was ranked
 * at, else the default for a new snapshot (top 50, no random layer). Falling back to the stored
 * size keeps `rank --snapshot <id>` from re-ranking (and overwriting) a finished sample at another
 * size just because a flag was left out.
 */
export async function resolveSampleSize(
  raw: string | undefined,
  snapshotId: string,
  layer: SampleLayer,
  flag = "--n",
): Promise<number> {
  if (raw === undefined) {
    const cfg = await findSnapshot(snapshotId);
    const stored = layer === "top" ? cfg?.topN : cfg?.randomN;
    if (stored !== undefined) return stored;
    return layer === "top" ? DEFAULT_TOP_N : 0;
  }
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 0 || (layer === "top" && n === 0)) {
    throw new Error(`${flag} must be a ${layer === "top" ? "positive" : "non-negative"} integer`);
  }
  return n;
}

/** Loads the snapshot, creating it from `defaults`, or updating its sample sizes and seed. */
export async function ensureSnapshot(
  snapshotId: string,
  defaults: Partial<Omit<SnapshotConfig, "snapshotId">> = {},
): Promise<SnapshotConfig> {
  const path = snapshotConfigPath(snapshotId);
  const existing = await findSnapshot(snapshotId);
  if (existing) {
    // Ecosystems ranked into the snapshot later join its list (in `ECOSYSTEMS` order).
    const ecosystems = defaults.ecosystems
      ? ECOSYSTEMS.filter((e) => existing.ecosystems.includes(e) || defaults.ecosystems!.includes(e))
      : existing.ecosystems;
    const updated: SnapshotConfig = {
      ...existing,
      ecosystems,
      ...(defaults.topN !== undefined ? { topN: defaults.topN } : {}),
      ...(defaults.randomN !== undefined ? { randomN: defaults.randomN } : {}),
      ...(defaults.seed !== undefined ? { seed: defaults.seed } : {}),
    };
    if (JSON.stringify(updated) !== JSON.stringify(existing)) await writeJson(path, updated);
    return updated;
  }
  const created: SnapshotConfig = {
    snapshotId,
    asOf: defaults.asOf ?? new Date().toISOString(),
    seed: defaults.seed ?? snapshotId,
    topN: defaults.topN ?? DEFAULT_TOP_N,
    randomN: defaults.randomN ?? 0,
    ecosystems: defaults.ecosystems ?? [...ECOSYSTEMS],
  };
  await writeJson(path, created);
  return created;
}

/**
 * Stamps `finishedAt` on the snapshot. Callers stamp only after a stage collected something new
 * (a network response or a new ranking), so re-running a fully reused or cached stage leaves the
 * committed config untouched. Runs in `finally` blocks, so a snapshot whose config was never
 * written (the stage failed before creating it) is left alone rather than masking that error.
 */
export async function finishSnapshot(snapshotId: string): Promise<void> {
  const path = snapshotConfigPath(snapshotId);
  const cfg = await readJsonIfExists<SnapshotConfig>(path);
  if (cfg) await writeJson(path, { ...cfg, finishedAt: new Date().toISOString() });
}

/** Every snapshot, newest `asOf` first. */
export async function listSnapshots(): Promise<SnapshotConfig[]> {
  let entries: string[];
  try {
    entries = await readdir(snapshotsDir());
  } catch {
    return [];
  }
  const configs = (
    await Promise.all(
      entries
        .filter((e) => e.endsWith(".json"))
        .sort()
        .map(async (name) => {
          try {
            return await readJson<SnapshotConfig>(join(snapshotsDir(), name));
          } catch (err) {
            // One unreadable config must not hide every other snapshot.
            console.warn(`skipping data/snapshots/${name}: ${(err as Error).message}`);
            return null;
          }
        }),
    )
  ).filter((c): c is SnapshotConfig => c !== null);
  return configs.sort((a, b) => (a.asOf < b.asOf ? 1 : a.asOf > b.asOf ? -1 : 0));
}

export async function resolveSnapshotId(explicit?: string): Promise<string> {
  if (explicit) return assertSnapshotId(explicit);
  const [latest] = await listSnapshots();
  if (!latest) throw new Error("no snapshots found in data/snapshots/ — run `rank` first");
  return latest.snapshotId;
}
