/**
 * Packagist samples: the top layer from Packagist's popular list (`rankTop`), and the random layer
 * (`drawSource`) from `packages/list.json`, dated by each package's p2 metadata.
 */

import { paginate } from "../../core/combinators.ts";
import type { DrawSource } from "../../core/draw.ts";
import { DRAW_CACHE_KEY, RANKING_CACHE_KEY, type EndpointPort } from "../../core/endpoint.ts";
import { newestBefore } from "../../core/versions.ts";
import type { Candidate } from "../../types.ts";
import { packagistP2, packagistPopular } from "./endpoints.ts";

export async function rankTop(n: number, port: EndpointPort): Promise<Candidate[]> {
  const rows: Array<{ name: string; downloads: number }> = [];
  await paginate({
    port,
    endpoint: packagistPopular,
    initialParams: { url: "https://packagist.org/explore/popular.json?per_page=100" },
    ctx: { ecosystem: "packagist", package: RANKING_CACHE_KEY },
    stopWhen: (page) => {
      if (!page.data?.packages.length) return true;
      rows.push(...page.data.packages);
      return rows.length >= n;
    },
    nextParams: (page) => (page.data?.next ? { url: page.data.next } : null),
  });
  if (rows.length === 0) throw new Error("no packages returned by Packagist popular.json");

  return rows.slice(0, n).map((r, i) => ({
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
      { ecosystem: "packagist", package: DRAW_CACHE_KEY },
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
