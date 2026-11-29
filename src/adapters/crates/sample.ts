/**
 * crates.io samples: the top layer from the crates API sorted by recent downloads (`rankTop`), and
 * the random layer (`drawSource`) from the database dump (`crates.csv` joined with `versions.csv`).
 */

import { parse } from "csv-parse";
import { paginate } from "../../core/combinators.ts";
import type { DrawSource } from "../../core/draw.ts";
import { pgTime, untar, type DumpLatest, type PipeSource } from "../../core/dump.ts";
import { RANKING_CACHE_KEY, type EndpointPort } from "../../core/endpoint.ts";
import { newestBefore } from "../../core/versions.ts";
import type { Candidate } from "../../types.ts";
import { cratesTopRanking } from "./endpoints.ts";
import { CRATES_RANKING_INITIAL_QUERY } from "./helpers.ts";

export async function rankTop(n: number, port: EndpointPort): Promise<Candidate[]> {
  // By name, so a crate repeated across pages counts once; only crates with a download count rank.
  const ranked = new Map<string, number>();
  let listed = 0;
  await paginate({
    port,
    endpoint: cratesTopRanking,
    initialParams: { query: CRATES_RANKING_INITIAL_QUERY },
    ctx: { ecosystem: "crates", package: RANKING_CACHE_KEY },
    stopWhen: (page) => {
      if (!page.data?.crates.length) return true;
      listed += page.data.crates.length;
      for (const c of page.data.crates) {
        if (c.recent_downloads != null && !ranked.has(c.name)) ranked.set(c.name, c.recent_downloads);
      }
      return ranked.size >= n;
    },
    nextParams: (page) => {
      const next = page.data?.meta?.next_page;
      return next ? { query: next } : null;
    },
  });
  if (listed === 0) throw new Error("no crates returned by crates.io ranking");

  return [...ranked]
    .map(([name, recent_downloads]) => ({ name, recent_downloads }))
    .sort((a, b) => b.recent_downloads - a.recent_downloads)
    .slice(0, n)
    .map((c, i) => ({
      ecosystem: "crates",
      name: c.name,
      layer: "top",
      rank: i + 1,
      rankFrame: "downloads",
      downloadCount: c.recent_downloads,
      dependentCount: null,
    }));
}


export const drawSource: DrawSource = {
  ecosystem: "crates",
  async nameList(port, ctx) {
    const file = await port.download("https://static.crates.io/db-dump.tar.gz", "crates-db-dump.tar.gz");
    const latest = await port.derived(file, `latest-${ctx.asOf.toISOString()}`, () =>
      cratesLatest(port.read(file), ctx.asOf),
    );
    return {
      names: latest.names,
      latestRelease: new Map(latest.releases),
      files: [file],
      method: "crates.io database dump: crates.csv, and versions.csv created_at",
    };
  },
};

/** Newest `versions.created_at` at or before `asOf` per crate, from the gzipped dump tarball's bytes. */
export async function cratesLatest(dump: AsyncIterable<Uint8Array>, asOf: Date): Promise<DumpLatest> {
  const names = new Map<string, string>();
  const newest = new Map<string, string>();
  for await (const entry of untar(dump, { gzip: true })) {
    const file = entry.header.name;
    if (file.endsWith("/data/crates.csv")) {
      for await (const row of csvRows<{ id: string; name: string }>(entry)) names.set(row.id, row.name);
    } else if (file.endsWith("/data/versions.csv")) {
      for await (const row of csvRows<{ crate_id: string; created_at: string }>(entry)) {
        const t = newestBefore([newest.get(row.crate_id), pgTime(row.created_at)], asOf);
        if (t) newest.set(row.crate_id, t);
      }
    } else {
      entry.resume();
    }
  }
  if (names.size === 0) throw new Error("no crates.csv in the crates.io dump");
  return {
    names: [...names.values()],
    releases: [...newest].flatMap(([id, t]): Array<[string, string]> =>
      names.has(id) ? [[names.get(id)!, t]] : [],
    ),
  };
}

/** A CSV tar entry's rows by header; an error in the entry (a truncated dump) rejects the walk. */
function csvRows<Row>(entry: PipeSource): AsyncIterable<Row> {
  const parser = parse({ columns: true });
  entry.on("error", (err: Error) => parser.destroy(err));
  return entry.pipe(parser);
}
