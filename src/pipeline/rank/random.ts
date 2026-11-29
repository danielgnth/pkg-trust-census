/**
 * The random layer for one ecosystem: the plug-in's `DrawSource` walked by the shared
 * `drawActive` (`src/core/draw.ts`), reading through a `LiveDrawPort` and journaling every
 * activity check so an interrupted draw resumes where it stopped.
 */

import type { RegistryPlugin } from "../../adapters/types.ts";
import { drawActive } from "../../core/draw.ts";
import type { HttpClient } from "../../http/client.ts";
import type { Candidate, DrawRecord } from "../../types.ts";
import { drawJournalPath, namesDir } from "../shared/paths.ts";
import { LiveDrawPort } from "./draw-port.ts";
import { openDrawJournal } from "./journal.ts";

export async function drawRandom(
  plugin: RegistryPlugin,
  opts: {
    n: number;
    seed: string;
    asOf: Date;
    snapshotId: string;
    http: HttpClient;
    onProgress?: ((msg: string) => void) | undefined;
  },
): Promise<{ rank_frame: "random"; draw: DrawRecord; candidates: Candidate[] }> {
  const ctx = { snapshotId: opts.snapshotId, asOf: opts.asOf, seed: opts.seed };
  const port = new LiveDrawPort(opts.http, { ...ctx, dir: namesDir(opts.snapshotId) });
  const journalPath = drawJournalPath(opts.snapshotId, plugin.id);
  const { candidates, record } = await drawActive(plugin.draw, opts.n, opts.seed, port, ctx, opts.onProgress, {
    journal: (seed) => openDrawJournal(journalPath, seed),
  });
  return { rank_frame: "random", draw: record, candidates };
}
