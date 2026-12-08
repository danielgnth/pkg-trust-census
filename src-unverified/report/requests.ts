/** `requests.json`: what the snapshot's response cache holds, per host and HTTP status, with the manifest's SHA-256. */

import { createHash } from "node:crypto";
import { join } from "node:path";
import type { CacheEntry } from "../../src/types.ts";
import { dataRootDefault } from "../shared.ts";

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of Bun.file(path).stream()) hash.update(chunk);
  return hash.digest("hex");
}

export interface RequestSummary {
  snapshot_id: string;
  /** `entries`: distinct cached requests (the newest record per URL); `bytes`: their bodies. */
  manifest: { sha256: string; entries: number; bytes: number };
  first_fetched: string | null;
  last_fetched: string | null;
  hosts: Record<string, Record<string, number>>;
}

export async function buildRequestSummary(
  snapshotId: string,
  dataRoot = dataRootDefault(),
): Promise<RequestSummary | null> {
  const path = join(dataRoot, "cache", snapshotId, "manifest.jsonl");
  const file = Bun.file(path);
  if (!(await file.exists())) return null;
  const lines = (await file.text()).split("\n").filter(Boolean);
  const latest = new Map<string, CacheEntry>();
  for (const line of lines) {
    try {
      const e = JSON.parse(line) as CacheEntry;
      latest.set(e.url, e);
    } catch {
      // Skip truncated final line if interrupted
    }
  }
  const hosts: RequestSummary["hosts"] = {};
  let bytes = 0;
  const times: string[] = [];
  for (const e of latest.values()) {
    const host = new URL(e.url.replace(/^(HEAD|POST) /, "").split(" ")[0]!).host;
    hosts[host] ??= {};
    hosts[host][String(e.httpStatus)] = (hosts[host][String(e.httpStatus)] ?? 0) + 1;
    bytes += e.bytes;
    times.push(e.fetchedAt);
  }
  times.sort();
  return {
    snapshot_id: snapshotId,
    manifest: {
      sha256: await sha256File(path),
      entries: latest.size,
      bytes,
    },
    first_fetched: times[0] ?? null,
    last_fetched: times.at(-1) ?? null,
    hosts: Object.fromEntries(Object.entries(hosts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  };
}