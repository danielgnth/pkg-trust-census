/**
 * npm samples: the top layer from ecosyste.ms re-ranked by npm's own download counts (`rankTop`),
 * and the random layer (`drawSource`) from deps.dev's seeded BigQuery name list, dated by each packument.
 */

import validateNpmName from "validate-npm-package-name";
import type { DrawSource } from "../../core/draw.ts";
import { RANKING_CACHE_KEY, type EndpointPort } from "../../core/endpoint.ts";
import { newestBefore } from "../../core/versions.ts";
import { rankFromEcosystems } from "../../providers/ecosystems-ms.ts";
import type { Candidate } from "../../types.ts";
import { npmDownloadsBulk, npmDownloadsScoped, npmPackument } from "./endpoints.ts";
import {
  DEPSDEV_SYSTEM,
  isNpmSecurityPlaceholder,
  NPM_BULK_DOWNLOADS_LIMIT,
  NPM_NO_RELEASE_LEFT,
} from "./helpers.ts";

export async function rankTop(n: number, port: EndpointPort): Promise<Candidate[]> {
  const seed = await rankFromEcosystems(port, {
    ecosystem: "npm",
    registry: "npmjs.org",
    sort: "downloads",
    n: Math.ceil(n * 1.2),
  });

  const counts = new Map<string, number>();
  const pctx = { ecosystem: "npm" as const, package: RANKING_CACHE_KEY };
  const names = seed.map((p) => p.name);
  const unscoped = names.filter((x) => !x.startsWith("@"));
  // The bulk downloads API takes no scoped names, so those are read one at a time.
  const scoped = names.filter((x) => x.startsWith("@"));

  const batches: string[][] = [];
  for (let i = 0; i < unscoped.length; i += NPM_BULK_DOWNLOADS_LIMIT) {
    batches.push(unscoped.slice(i, i + NPM_BULK_DOWNLOADS_LIMIT));
  }
  // A one-name "bulk" request is answered in the single-package shape, so a lone last name
  // is read like a scoped one.
  const single = [...(batches.at(-1)?.length === 1 ? batches.pop()! : []), ...scoped];

  for (const batch of batches) {
    const res = await port.read(npmDownloadsBulk, { names: batch }, pctx);
    for (const [pkg, row] of Object.entries(res.data ?? {})) {
      if (typeof row?.downloads === "number") counts.set(pkg, row.downloads);
    }
  }
  for (const pkg of single) {
    const res = await port.read(npmDownloadsScoped, { package: pkg }, pctx);
    if (typeof res.data?.downloads === "number") counts.set(pkg, res.data.downloads);
  }

  return seed
    .map((p) => ({ name: p.name, downloads: counts.get(p.name) ?? p.downloads }))
    .filter((p): p is { name: string; downloads: number } => p.downloads != null)
    .sort((a, b) => b.downloads - a.downloads)
    .slice(0, n)
    .map((p, i) => ({
      ecosystem: "npm",
      name: p.name,
      layer: "top",
      rank: i + 1,
      rankFrame: "downloads",
      downloadCount: p.downloads,
      dependentCount: null,
    }));
}


export const drawSource: DrawSource = {
  ecosystem: "npm",
  async nameList(port) {
    const bq = await port.seededNames("npm", DEPSDEV_SYSTEM);
    return { names: [], files: [], method: bq.method, ordered: bq.ordered };
  },
  async activity(name, port, ctx) {
    if (!validateNpmName(name).validForOldPackages) {
      return { latestRelease: null, missing: "not a valid npm package name" };
    }
    const res = await port.endpoints.read(npmPackument, { package: name }, { ecosystem: "npm", package: name });
    if (!res.data) return { latestRelease: null, missing: "not on npm" };
    const releases = Object.keys(res.data.versions ?? {}).filter((v) => !isNpmSecurityPlaceholder(v));
    // Kept as one reason for both an empty and a placeholder-only version map: the rejection
    // reason is part of the draw record, which must stay byte-identical for a given seed.
    if (releases.length === 0) return { latestRelease: null, missing: NPM_NO_RELEASE_LEFT };
    const timeMap = res.data.time ?? {};
    return {
      latestRelease: newestBefore(
        releases.map((v) => (typeof timeMap[v] === "string" ? (timeMap[v] as string) : null)),
        ctx.asOf,
      ),
    };
  },
};
