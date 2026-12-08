/**
 * Shared provider: `packages.ecosyste.ms` candidate ranking endpoint + Zod schema.
 * Used to seed top-sample rankings for npm, RubyGems, Go, and Maven Central.
 */

import { z } from "zod";
import { defineEndpoint, RANKING_CACHE_KEY, type EndpointPort } from "../core/endpoint.ts";
import type { EcosystemId, HostPolicy } from "../types.ts";


export const ECOSYSTEMS_MS_HOSTS: Readonly<Record<string, HostPolicy>> = {
  "packages.ecosyste.ms": { rps: 2, concurrency: 2 },
};

export const EcosystemsPackageSchema = z.looseObject({
  name: z.string(),
  downloads: z.number().nullable(),
  dependent_packages_count: z.number().nullable(),
});

export type EcosystemsPackage = z.output<typeof EcosystemsPackageSchema>;

export const ecosystemsMsPackages = defineEndpoint({
  id: "ecosystems_ms.packages",
  source: "ecosyste.ms",
  method: "GET",
  urlTemplate:
    "https://packages.ecosyste.ms/api/v1/registries/{registry}/packages?sort={sort}&order=desc&per_page={perPage}&page={page}",
  wireFormat: "json",
  schema: z.array(EcosystemsPackageSchema),
  request: (p: {
    registry: string;
    sort: "downloads" | "dependent_packages_count";
    perPage?: number;
    page: number;
  }) => ({
    url:
      `https://packages.ecosyste.ms/api/v1/registries/${p.registry}/packages?sort=${p.sort}&order=desc` +
      `&per_page=${p.perPage ?? 100}&page=${p.page}`,
  }),
});

export async function rankFromEcosystems(
  port: EndpointPort,
  opts: {
    ecosystem: EcosystemId;
    registry: string;
    sort: "downloads" | "dependent_packages_count";
    n: number;
    /** Rows that may be ranked (e.g. with a known metric); others are skipped before counting `n`. */
    accept?: (pkg: EcosystemsPackage) => boolean;
  },
): Promise<EcosystemsPackage[]> {
  const perPage = 100;
  const seen = new Map<string, EcosystemsPackage>();

  for (let page = 1; seen.size < opts.n; page++) {
    const res = await port.read(
      ecosystemsMsPackages,
      { registry: opts.registry, sort: opts.sort, perPage, page },
      { ecosystem: opts.ecosystem, package: RANKING_CACHE_KEY },
    );
    if (!res.data || res.data.length === 0) break;
    for (const pkg of res.data) {
      if (pkg.name && !seen.has(pkg.name) && (opts.accept?.(pkg) ?? true)) seen.set(pkg.name, pkg);
    }
    if (res.data.length < perPage) break;
  }

  if (seen.size === 0) throw new Error(`no packages from ecosyste.ms for ${opts.registry}`);
  return [...seen.values()]
    .sort((a, b) => (b[opts.sort] ?? -1) - (a[opts.sort] ?? -1))
    .slice(0, opts.n);
}
