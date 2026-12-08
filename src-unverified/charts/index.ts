#!/usr/bin/env bun
/**
 * Exploratory SVG charts — OUTSIDE OF VERIFICATION SCOPE (see src-unverified/README.md).
 *
 * Reads ONLY `data/out/<snapshot>/aggregate.json` and writes `data/out/<snapshot>/charts/*.svg`:
 * `matrix-<layer>.svg` (`matrix.ts`), `adoption-<layer>.svg` (`adoption.ts`), `downgrades.svg`
 * (`downgrades.ts`), and `layers.svg` (`layers.ts`) when both layers exist. Never imported by
 * `src/` and never used to produce paper numbers. Ecosystem labels and publishing models come
 * from the plug-in metadata in `aggregate.json`, so a new ecosystem renders without changes here.
 */

import { rm } from "node:fs/promises";
import { join } from "node:path";
import { dataRootDefault, Ecosystems, loadAggregate, snapshotFromArgs, writeFiles } from "../shared.ts";
import { adoptionOverviewSvg } from "./adoption.ts";
import { downgradesSvg } from "./downgrades.ts";
import { layersSvg } from "./layers.ts";
import { matrixSvg } from "./matrix.ts";

export async function renderChartsForSnapshot(snapshotId: string, dataRoot = dataRootDefault()): Promise<string[]> {
  const dir = join(dataRoot, "out", snapshotId);
  const agg = await loadAggregate(dir);
  const top = agg.layers.top;
  if (!top) throw new Error(`no top layer in ${dir}/aggregate.json`);
  const random = agg.layers.random ?? null;
  const eco = new Ecosystems(agg.ecosystems);

  const files: Array<[string, string]> = [
    ["matrix-top.svg", matrixSvg(top, eco)],
    ["adoption-top.svg", adoptionOverviewSvg(top, eco)],
    ["downgrades.svg", downgradesSvg(top, random, eco)],
    ...(random
      ? ([
          ["matrix-random.svg", matrixSvg(random, eco)],
          ["adoption-random.svg", adoptionOverviewSvg(random, eco)],
          ["layers.svg", layersSvg(top, random, eco)],
        ] as Array<[string, string]>)
      : []),
  ];
  const chartsDir = join(dir, "charts");
  await rm(chartsDir, { recursive: true, force: true });
  return writeFiles(chartsDir, files);
}

if (import.meta.main) {
  const dataRoot = dataRootDefault();
  const snapshotId = await snapshotFromArgs(dataRoot);
  const written = await renderChartsForSnapshot(snapshotId, dataRoot);
  console.log(`[viz] wrote ${written.length} exploratory charts -> ${join(dataRoot, "out", snapshotId, "charts")}`);
}
