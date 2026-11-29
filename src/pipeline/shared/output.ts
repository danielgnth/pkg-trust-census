/**
 * The one way a step writes its result files: it builds a list of `OutputFile`s (path relative
 * to the snapshot's `data/out/<id>/`, plus the encoded body) and hands them to `writeOutputs`.
 * CSVs come from `defineCsv` (`csv.ts`); JSON, JSONL, and gzipped JSONL from the helpers below.
 */

import { join } from "node:path";
import { encodeJson, encodeJsonl, writeFile } from "./files.ts";

export interface OutputFile {
  /** Path relative to the output directory, e.g. `paper/adoption.csv`. */
  file: string;
  body: string | Uint8Array;
}

export const jsonOutput = (file: string, value: unknown): OutputFile => ({ file, body: encodeJson(value) });

export const jsonlOutput = (file: string, rows: readonly unknown[]): OutputFile => ({
  file,
  body: encodeJsonl(rows),
});

export const gzipJsonlOutput = (file: string, rows: readonly unknown[]): OutputFile => ({
  file,
  body: Bun.gzipSync(new TextEncoder().encode(encodeJsonl(rows))),
});

/** Writes every output under `dir` (creating subdirectories) and returns their file names in order. */
export async function writeOutputs(dir: string, outputs: readonly OutputFile[]): Promise<string[]> {
  for (const o of outputs) await writeFile(join(dir, o.file), o.body);
  return outputs.map((o) => o.file);
}
