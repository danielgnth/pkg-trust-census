/**
 * Maven Central samples: the top layer from ecosyste.ms by dependents (`rankTop`), and the random
 * layer (`drawSource`) from deps.dev's seeded BigQuery name list, dated by `maven-metadata.xml`.
 */

import type { DrawSource } from "../../core/draw.ts";
import type { EndpointPort } from "../../core/endpoint.ts";
import { newestBefore } from "../../core/versions.ts";
import { rankFromEcosystems } from "../../providers/ecosystems-ms.ts";
import type { Candidate } from "../../types.ts";
import { mavenMetadataXml } from "./endpoints.ts";
import { DEPSDEV_SYSTEM } from "./helpers.ts";

export async function rankTop(n: number, port: EndpointPort): Promise<Candidate[]> {
  const rows = await rankFromEcosystems(port, {
    ecosystem: "maven",
    registry: "repo1.maven.org",
    sort: "dependent_packages_count",
    n,
    accept: (r) => r.dependent_packages_count != null && r.name.includes(":"),
  });
  return rows
    .map((r, i) => ({
      ecosystem: "maven",
      name: r.name,
      layer: "top",
      rank: i + 1,
      rankFrame: "dependents",
      downloadCount: null,
      dependentCount: r.dependent_packages_count,
    }));
}


export const drawSource: DrawSource = {
  ecosystem: "maven",
  async nameList(port) {
    const bq = await port.seededNames("maven", DEPSDEV_SYSTEM);
    return { names: [], files: [], method: bq.method, ordered: bq.ordered };
  },
  async activity(name, port, ctx) {
    if (!/^[^:\s/]+:[^:\s/]+$/.test(name)) {
      return { latestRelease: null, missing: "not a Maven groupId:artifactId" };
    }
    // `<lastUpdated>` is not part of the endpoint's projected schema, so the raw body is read.
    const req = mavenMetadataXml.request({ coordinates: name });
    const res = await port.get(req.url, { ecosystem: "maven", package: name });
    if (res.status !== 200) {
      return { latestRelease: null, missing: `no maven-metadata.xml (HTTP ${res.status})` };
    }
    // The landmark `parseMavenMetadataXml` checks: an HTML error page served with 200 is no
    // metadata at all, not a package without a `<lastUpdated>`.
    if (!/<metadata[\s>]/.test(res.body)) {
      return { latestRelease: null, missing: "maven-metadata.xml is not Maven metadata XML" };
    }
    const m = /<lastUpdated>\s*(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*<\/lastUpdated>/.exec(
      res.body,
    );
    return {
      latestRelease: m
        ? newestBefore([`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`], ctx.asOf)
        : null,
    };
  },
};
