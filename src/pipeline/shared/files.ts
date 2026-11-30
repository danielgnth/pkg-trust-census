/**
 * Reading and writing the pipeline's flat files: JSON, JSON Lines, and gzipped JSON Lines.
 * Writes go through `writeOutputs` (`output.ts`); these are the matching readers plus the
 * encoders the output helpers use.
 */

import { mkdir, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";

/** Pretty JSON with a trailing newline, the format of every `.json` result file. */
export const encodeJson = (value: unknown): string => JSON.stringify(value, null, 2) + "\n";

/** One JSON document per line, newline-terminated (empty for no rows). */
export const encodeJsonl = (rows: readonly unknown[]): string =>
  rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : "");

const parseLines = <T>(text: string): T[] =>
  text
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as T);

/**
 * Writes `body` to `path`, creating parent directories. The body goes to a sibling file that is
 * then renamed over `path`, so an interrupted run never leaves a half-written result behind.
 */
export async function writeFile(path: string, body: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  // Unique per process, so two runs writing the same result never share a temp file.
  const partial = `${path}.${process.pid}.partial`;
  try {
    await Bun.write(partial, body);
    await rename(partial, path);
  } catch (err) {
    await rm(partial, { force: true });
    throw err;
  }
}

export const writeJson = (path: string, value: unknown): Promise<void> => writeFile(path, encodeJson(value));

export async function readJson<T>(path: string, missing?: string): Promise<T> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new Error(missing ?? `missing file: ${path}`);
  return (await file.json()) as T;
}

export async function readJsonIfExists<T>(path: string): Promise<T | null> {
  const file = Bun.file(path);
  return (await file.exists()) ? ((await file.json()) as T) : null;
}

/** Like `readJsonIfExists`, but a file that does not parse (cut short by a crash) also reads as null. */
export async function readJsonIfValid<T>(path: string): Promise<T | null> {
  try {
    return await readJsonIfExists<T>(path);
  } catch {
    return null;
  }
}

export async function readJsonl<T>(path: string): Promise<T[]> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new Error(`missing file: ${path}`);
  return parseLines<T>(await file.text());
}

export async function readGzipJsonl<T>(path: string): Promise<T[]> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new Error(`missing file: ${path}`);
  return parseLines<T>(new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await file.arrayBuffer()))));
}

/** Test helper and gzip encoder for `signals.jsonl.gz`. */
export const writeGzipJsonl = (path: string, rows: readonly unknown[]): Promise<void> =>
  writeFile(path, Bun.gzipSync(new TextEncoder().encode(encodeJsonl(rows))));
