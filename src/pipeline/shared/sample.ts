/**
 * The sample files `rank` writes (`data/rankings/<eco>_<id>[_random].json`) and the readers the
 * later steps use: `fetch` and `extract` iterate the merged sample, `aggregate` exports the
 * random-draw records.
 */

import {
  ECOSYSTEMS,
  SAMPLE_LAYERS,
  type Candidate,
  type DrawRecord,
  type EcosystemId,
  type RankFrame,
  type SampleLayer,
} from "../../types.ts";
import { readJsonIfExists } from "./files.ts";
import { byCodepoint } from "./util.ts";
import { rankingPath } from "./paths.ts";

export interface StoredRanking {
  ecosystem: EcosystemId;
  snapshot_id: string;
  layer: SampleLayer;
  rank_frame?: RankFrame;
  requested_n: number;
  returned: number;
  generated_at?: string;
  draw?: DrawRecord;
  candidates: Candidate[];
}

/**
 * The stored ranking for one layer, or null when it is missing, unreadable, truncated, or was
 * made for another `n` or seed (when those are given).
 */
export async function readRanking(
  ecosystem: EcosystemId,
  snapshotId: string,
  layer: SampleLayer,
  expect: { n?: number; seed?: string } = {},
): Promise<StoredRanking | null> {
  let stored: StoredRanking | null;
  try {
    stored = await readJsonIfExists<StoredRanking>(rankingPath(ecosystem, snapshotId, layer));
  } catch {
    return null;
  }
  if (!stored || !Array.isArray(stored.candidates)) return null;
  const storedLayer = stored.layer ?? "top";
  if (storedLayer !== layer || stored.returned !== stored.candidates.length) return null;
  if (expect.n !== undefined && stored.requested_n !== expect.n) return null;
  if (layer === "random" && expect.seed !== undefined && stored.draw?.seed !== expect.seed) return null;
  return {
    ...stored,
    layer: storedLayer,
    candidates: stored.candidates.map((c) => ({ ...c, layer: c.layer ?? storedLayer })),
  };
}

/** One sampled package, merged across the layers it was drawn into. */
export interface SampledPackage {
  candidate: Candidate;
  layers: SampleLayer[];
  topRank: number | null;
  randomRank: number | null;
  topRankFrame: RankFrame | null;
  downloadCount: number | null;
  dependentCount: number | null;
}

export interface Sample {
  layersPresent: SampleLayer[];
  /** Per ecosystem, packages sorted by name; a package in both layers appears once. */
  byEcosystem: Map<EcosystemId, SampledPackage[]>;
}

export async function loadSampledPackages(
  snapshotId: string,
  ecosystems: readonly EcosystemId[] = ECOSYSTEMS,
): Promise<Sample> {
  const layersPresent = new Set<SampleLayer>();
  const byEcosystem = new Map<EcosystemId, SampledPackage[]>();

  for (const eco of ecosystems) {
    const merged = new Map<string, SampledPackage>();
    for (const layer of SAMPLE_LAYERS) {
      const stored = await readRanking(eco, snapshotId, layer);
      if (!stored?.candidates.length) continue;
      layersPresent.add(layer);
      for (const c of stored.candidates) addToSample(merged, c, layer);
    }
    if (merged.size > 0) {
      byEcosystem.set(eco, [...merged.values()].sort((a, b) => byCodepoint(a.candidate.name, b.candidate.name)));
    }
  }
  return { layersPresent: SAMPLE_LAYERS.filter((l) => layersPresent.has(l)), byEcosystem };
}

function addToSample(merged: Map<string, SampledPackage>, c: Candidate, layer: SampleLayer): void {
  const existing = merged.get(c.name);
  if (!existing) {
    merged.set(c.name, {
      candidate: c,
      layers: [layer],
      topRank: layer === "top" ? c.rank : null,
      randomRank: layer === "random" ? c.rank : null,
      topRankFrame: layer === "top" ? c.rankFrame : null,
      downloadCount: c.downloadCount,
      dependentCount: c.dependentCount,
    });
    return;
  }
  if (!existing.layers.includes(layer)) existing.layers.push(layer);
  if (layer === "top") {
    existing.topRank = c.rank;
    existing.topRankFrame = c.rankFrame;
    existing.downloadCount ??= c.downloadCount;
    existing.dependentCount ??= c.dependentCount;
  } else {
    existing.randomRank = c.rank;
  }
}

/** The random draw's record per ecosystem that has one, in `ECOSYSTEMS` order. */
export async function loadDrawRecords(snapshotId: string): Promise<DrawRecord[]> {
  const out: DrawRecord[] = [];
  for (const eco of ECOSYSTEMS) {
    const stored = await readRanking(eco, snapshotId, "random");
    if (stored?.draw) out.push(stored.draw);
  }
  return out;
}
