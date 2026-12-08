/**
 * Step 1 (`rank`): builds or reuses each ecosystem's sample for one layer and stores it in
 * `data/rankings/<eco>_<id>[_random].json`.
 *  - top layer: `RegistryPlugin.rankTop` (`src/adapters/<eco>/sample.ts`)
 *  - random layer: `drawActive` over `RegistryPlugin.draw`, through `LiveDrawPort` (`random.ts`)
 * One failing ecosystem does not stop the others; failures are thrown together at the end.
 */

import { rm } from "node:fs/promises";
import { getPlugin } from "../../adapters/index.ts";
import { LiveCachingPort, type HttpClient } from "../../http/client.ts";
import type { Candidate, DrawRecord, EcosystemId, RankFrame, SampleLayer } from "../../types.ts";
import { writeJson } from "../shared/files.ts";
import { errorMessage } from "../shared/util.ts";
import { drawJournalPath, rankingPath } from "../shared/paths.ts";
import { readRanking, type StoredRanking } from "../shared/sample.ts";
import { ensureSnapshot } from "../shared/snapshot.ts";
import { drawRandom } from "./random.ts";

export interface RankResult {
  ecosystem: EcosystemId;
  layer: SampleLayer;
  count: number;
  path: string;
  reused?: boolean;
}

export interface RankFailure {
  ecosystem: EcosystemId;
  error: string;
}

export class RankIncompleteError extends Error {
  constructor(
    readonly results: RankResult[],
    readonly failures: RankFailure[],
  ) {
    super(`ranking incomplete for ${failures.map((f) => f.ecosystem).join(", ")}`);
    this.name = "RankIncompleteError";
  }
}

export async function runRank(opts: {
  ecosystems: readonly EcosystemId[];
  n: number;
  snapshotId: string;
  layer?: SampleLayer | undefined;
  seed?: string | undefined;
  fresh?: boolean | undefined;
  http: HttpClient;
  onProgress?: ((msg: string) => void) | undefined;
}): Promise<RankResult[]> {
  const { snapshotId, n } = opts;
  const layer = opts.layer ?? "top";
  const cfg = await ensureSnapshot(snapshotId, {
    ...(layer === "top" ? { topN: n } : { randomN: n }),
    ...(opts.seed ? { seed: opts.seed } : {}),
    ecosystems: [...opts.ecosystems],
  });
  const seed = opts.seed ?? cfg.seed ?? snapshotId;
  const asOf = new Date(cfg.asOf);
  const port = new LiveCachingPort(opts.http);

  const results: RankResult[] = [];
  const failures: RankFailure[] = [];
  for (const eco of opts.ecosystems) {
    const path = rankingPath(eco, snapshotId, layer);
    // The journal belongs to the random draw; a fresh top ranking must not discard it.
    if (opts.fresh && layer === "random") await rm(drawJournalPath(snapshotId, eco), { force: true });

    const stored = opts.fresh ? null : await readRanking(eco, snapshotId, layer, { n, seed });
    if (stored) {
      results.push({ ecosystem: eco, layer, count: stored.candidates.length, path, reused: true });
      opts.onProgress?.(`[${eco}] ${layer}: reused ${stored.candidates.length} candidates from ${path}`);
      continue;
    }

    const plugin = getPlugin(eco);
    let ranked: Ranked;
    try {
      ranked =
        layer === "top"
          ? { rank_frame: plugin.rankFrame, candidates: await plugin.rankTop(n, port) }
          : await drawRandom(plugin, { n, seed, asOf, snapshotId, http: opts.http, onProgress: opts.onProgress });
    } catch (err) {
      const error = errorMessage(err);
      failures.push({ ecosystem: eco, error });
      opts.onProgress?.(`[${eco}] ${layer} failed: ${error}`);
      continue;
    }

    await writeJson(path, storedRanking(eco, snapshotId, layer, n, ranked));
    results.push({ ecosystem: eco, layer, count: ranked.candidates.length, path });
    opts.onProgress?.(`[${eco}] ${layer}: wrote ${ranked.candidates.length} -> ${path}`);
  }

  if (failures.length) throw new RankIncompleteError(results, failures);
  return results;
}

type Ranked = { rank_frame: RankFrame; draw?: DrawRecord; candidates: Candidate[] };

function storedRanking(ecosystem: EcosystemId, snapshotId: string, layer: SampleLayer, n: number, ranked: Ranked): StoredRanking {
  return {
    ecosystem,
    snapshot_id: snapshotId,
    layer,
    rank_frame: ranked.rank_frame,
    ...(ranked.draw ? { draw: ranked.draw } : {}),
    requested_n: n,
    returned: ranked.candidates.length,
    generated_at: new Date().toISOString(),
    candidates: ranked.candidates,
  };
}
