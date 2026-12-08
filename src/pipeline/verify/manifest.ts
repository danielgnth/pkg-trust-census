/** Strict reading of the cache's `manifest.jsonl`: only the final line may be truncated. */

import type { CacheEntry } from "../../types.ts";
import type { ErrorLog } from "./errors.ts";

/** The latest manifest entry per cache key. */
export async function loadManifest(path: string, log: ErrorLog): Promise<Map<string, CacheEntry>> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new Error(`missing cache manifest at ${path}`);
  const lines = (await file.text()).split("\n").filter((l) => l.trim().length > 0);
  const entries = new Map<string, CacheEntry>();
  for (const [i, line] of lines.entries()) {
    try {
      const e = JSON.parse(line) as CacheEntry;
      entries.set(e.url, e);
    } catch {
      // An interrupted write may truncate the last line; anything earlier is corruption.
      if (i < lines.length - 1) log.push(`corrupt JSON line ${i + 1} in manifest.jsonl`);
    }
  }
  return entries;
}
