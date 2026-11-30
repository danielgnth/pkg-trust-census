/**
 * Packagist samples: the top layer from Packagist's popular list (`rankTop`), and the random layer
 * (`drawSource`) from `packages/list.json`, dated by each package's p2 metadata.
 */

import { paginate } from "../../core/combinators.ts";
import type { DrawSource } from "../../core/draw.ts";
import { RANKING_CACHE_KEY, type EndpointPort } from "../../core/endpoint.ts";
import { newestBefore } from "../../core/versions.ts";
import type { Candidate } from "../../types.ts";
import { packagistP2, packagistPopular } from "./endpoints.ts";

export async function rankTop(n: number, port: EndpointPort): Promise<Candidate[]> {
  // Keyed by name: a package moving across a page boundary while paging is listed twice.
  const rows = new Map<string, { name: string; downloads: number }>();
  await paginate({
    port,
    endpoint: packagistPopular,
    initialParams: { url: "https://packagist.org/explore/popular.json?per_page=100" },
    ctx: { ecosystem: "packagist", package: RANKING_CACHE_KEY },
    stopWhen: (page) => {
      if (!page.data?.packages.length) return true;
      for (const p of page.data.packages) if (!rows.has(p.name)) rows.set(p.name, p);
      return rows.size >= n;
    },
    nextParams: (page) => (page.data?.next ? { url: page.data.next } : null),
  });
  if (rows.size === 0) throw new Error("no packages returned by Packagist popular.json");

  return [...rows.values()].slice(0, n).map((r, i) => ({
    ecosystem: "packagist",
    name: r.name,
    layer: "top",
    rank: i + 1,
    rankFrame: "downloads",
    downloadCount: r.downloads,
    dependentCount: null,
  }));
}


export const drawSource: DrawSource = {
  ecosystem: "packagist",
  async nameList(port) {
    const file = await port.download("https://packagist.org/packages/list.json", "packagist-list.json");
    const list = await port.json<{ packageNames: string[] }>(file);
    return {
      names: list.packageNames,
      files: [file],
      method: "packages/list.json: every package name",
    };
  },
  async activity(name, port, ctx) {
    const res = await port.endpoints.read(
      packagistP2,
      { package: name },
      { ecosystem: "packagist", package: name },
    );
    if (!res.data) return { latestRelease: null };
    return {
      latestRelease: newestBefore(
        (res.data.packages?.[name] ?? []).map((v) => v.time),
        ctx.asOf,
      ),
    };
  },
};
