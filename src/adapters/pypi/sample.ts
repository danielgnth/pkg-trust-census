/**
 * PyPI samples: the top layer from hugovk/top-pypi-packages (`rankTop`), and the random layer
 * (`drawSource`) from every project in the Simple API root, dated by each project's Simple page.
 */

import type { DrawSource } from "../../core/draw.ts";
import { RANKING_CACHE_KEY, type EndpointPort } from "../../core/endpoint.ts";
import { newestBefore } from "../../core/versions.ts";
import type { Candidate } from "../../types.ts";
import { pypiSimpleIndex, pypiTopRanking } from "./endpoints.ts";
import { groupPypiVersions, normalizePypiName, SIMPLE_ACCEPT } from "./helpers.ts";

export async function rankTop(n: number, port: EndpointPort): Promise<Candidate[]> {
  const res = await port.read(pypiTopRanking, undefined, {
    ecosystem: "pypi",
    package: RANKING_CACHE_KEY,
  });
  if (!res.data?.rows.length) throw new Error("no rows in PyPI top ranking source");
  // Normalized before cutting to `n`: two spellings of one project are one candidate.
  const byName = new Map<string, { name: string; download_count: number }>();
  for (const row of [...res.data.rows].sort((a, b) => b.download_count - a.download_count)) {
    const name = normalizePypiName(row.project);
    if (!byName.has(name)) byName.set(name, { name, download_count: row.download_count });
  }
  return [...byName.values()]
    .slice(0, n)
    .map((row, i) => ({
      ecosystem: "pypi",
      name: row.name,
      layer: "top",
      rank: i + 1,
      rankFrame: "downloads",
      downloadCount: row.download_count,
      dependentCount: null,
    }));
}


export const drawSource: DrawSource = {
  ecosystem: "pypi",
  async nameList(port) {
    const file = await port.download("https://pypi.org/simple/", "pypi-simple.json", {
      Accept: SIMPLE_ACCEPT,
    });
    const index = await port.json<{ projects: Array<{ name: string }> }>(file);
    return {
      names: index.projects.map((p) => normalizePypiName(p.name)),
      files: [file],
      method: "every project in the Simple API root (PEP 691 JSON)",
    };
  },
  async activity(name, port, ctx) {
    const res = await port.endpoints.read(pypiSimpleIndex, { package: name }, { ecosystem: "pypi", package: name });
    if (!res.data) return { latestRelease: null, missing: "no longer on PyPI" };
    return {
      latestRelease: newestBefore(
        groupPypiVersions(name, res.data).map((v) => v.publishedAt),
        ctx.asOf,
      ),
    };
  },
};
