#!/usr/bin/env bun
/**
 * Human-readable report — OUTSIDE OF VERIFICATION SCOPE (see src-unverified/README.md).
 *
 * Renders, from finished flat files only (and nothing from `src/` but `src/types.ts`):
 *   - `paper.md`     (`paper-md.ts`)    census results, from `aggregate.json` + `random/draw.json`
 *   - `summary.md`   (`summary-md.ts`)  sample coverage
 *   - `layers.csv`   (`layers-csv.ts`)  top vs random shares
 *   - `requests.json` (`requests.ts`)   the response cache per host, from `data/cache/<id>/manifest.jsonl`
 *   - `registry.md` / `registry.csv` (`registry.ts`) when `data/bigquery/<id>/attestations.json` exists
 * The paper's numbers come from the verified `paper/*.csv` tables, never from this output.
 */

import { join } from "node:path";
import type { DrawRecord, RegistryRow, StoredQuery } from "../../src/types.ts";
import { dataRootDefault, Ecosystems, loadAggregate, readJsonIfExists, snapshotFromArgs, writeFiles } from "../shared.ts";
import { renderLayersCsv } from "./layers-csv.ts";
import { renderPaperMarkdown } from "./paper-md.ts";
import { renderRegistryCsv, renderRegistryMarkdown } from "./registry.ts";
import { buildRequestSummary } from "./requests.ts";
import { renderSummaryMarkdown } from "./summary-md.ts";

export async function renderReportForSnapshot(
  snapshotId: string,
  dataRoot = dataRootDefault(),
): Promise<{ dir: string; files: string[] }> {
  const dir = join(dataRoot, "out", snapshotId);
  const agg = await loadAggregate(dir);
  const eco = new Ecosystems(agg.ecosystems);
  const top = agg.layers.top;
  if (!top) throw new Error(`snapshot ${snapshotId} has no top sample layer`);
  const random = agg.layers.random ?? null;
  const draws = (await readJsonIfExists<{ draws: DrawRecord[] }>(join(dir, "random", "draw.json")))?.draws ?? [];
  const registry = await readJsonIfExists<StoredQuery<RegistryRow>>(join(dataRoot, "bigquery", snapshotId, "attestations.json"));
  const requests = await buildRequestSummary(snapshotId, dataRoot);

  const files: Array<[string, string]> = [
    ["paper.md", renderPaperMarkdown(eco, agg, top, random, draws)],
    ["summary.md", renderSummaryMarkdown(eco, agg, top, random)],
    ["layers.csv", renderLayersCsv(top, random)],
    ...(requests ? [["requests.json", JSON.stringify(requests, null, 2) + "\n"] as [string, string]] : []),
    ...(registry
      ? ([
          ["registry.md", renderRegistryMarkdown(eco, registry, random, top.quarters, snapshotId)],
          ["registry.csv", renderRegistryCsv(registry)],
        ] as Array<[string, string]>)
      : []),
  ];
  return { dir, files: await writeFiles(dir, files) };
}

if (import.meta.main) {
  const dataRoot = dataRootDefault();
  const { dir, files } = await renderReportForSnapshot(await snapshotFromArgs(dataRoot), dataRoot);
  console.log(`[report] wrote ${files.length} files -> ${dir} (${files.join(", ")})`);
}
