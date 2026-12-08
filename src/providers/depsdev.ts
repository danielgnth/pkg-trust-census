/**
 * Shared provider, declarations only: the `deps.dev` REST API v3 endpoint (release-by-release
 * agreement oracle), the `bigquery-public-data.deps_dev_v1` queries + row schemas (seeded
 * random-sample name lists for npm & Maven Central, whole-registry Sigstore attestation counts),
 * and host pacing. No I/O: running the queries lives in `depsdev-bigquery.ts`, so registering
 * these schemas (adapters, offline `extract`) never loads the BigQuery client.
 */

import { z } from "zod";
import { defineBigQueryEndpoint, defineEndpoint } from "../core/endpoint.ts";
import type { HostPolicy, QueryStats, RegistryRow, StoredQuery } from "../types.ts";

export type { QueryStats, RegistryRow, StoredQuery };

export const DEPSDEV_DATASET = "bigquery-public-data.deps_dev_v1";

export const DEPSDEV_HOSTS: Readonly<Record<string, HostPolicy>> = {
  "api.deps.dev": { rps: 4, concurrency: 4 },
};

// ---------------------------------------------------------------------------
// 1. REST v3 Version Endpoint (Oracle Agreement Check)
// ---------------------------------------------------------------------------

export const depsdevVersion = defineEndpoint({
  id: "depsdev.version",
  source: "deps.dev",
  method: "GET",
  urlTemplate: "https://api.deps.dev/v3/systems/{system}/packages/{package}/versions/{version}",
  wireFormat: "json",
  schema: z.looseObject({
    attestations: z
      .array(
        z.looseObject({
          type: z.string().optional(),
          url: z.string().optional(),
          verified: z.boolean().optional(),
          sourceRepository: z.string().optional(),
          commit: z.string().optional(),
        }),
      )
      .optional(),
  }),
  request: (p: { system: string; package: string; version: string }) => ({
    url: `https://api.deps.dev/v3/systems/${p.system}/packages/${encodeURIComponent(p.package)}/versions/${encodeURIComponent(p.version)}`,
  }),
});

// ---------------------------------------------------------------------------
// 2. BigQuery Endpoints & Schemas
// ---------------------------------------------------------------------------

export const depsdevSnapshotQuery = defineBigQueryEndpoint({
  id: "depsdev.bigquery.latest_snapshot",
  source: "deps.dev",
  dataset: `${DEPSDEV_DATASET}.Snapshots`,
  description: "Newest deps.dev weekly snapshot timestamp at or before the census snapshot instant.",
  sql: `SELECT MAX(Time) AS time FROM \`${DEPSDEV_DATASET}.Snapshots\` WHERE Time <= TIMESTAMP(@asOf)`,
  rowSchema: z.object({ time: z.string().nullable() }),
});

export const depsdevSeededNamesQuery = defineBigQueryEndpoint({
  id: "depsdev.bigquery.seeded_names",
  source: "deps.dev",
  dataset: `${DEPSDEV_DATASET}.PackageVersions`,
  description: "Distinct package names for one ecosystem ordered deterministically by FARM_FINGERPRINT(seed:name).",
  sql: `
SELECT name FROM (
  SELECT DISTINCT Name AS name
  FROM \`${DEPSDEV_DATASET}.PackageVersions\`
  WHERE SnapshotAt = TIMESTAMP(@snapshot) AND System = @system
)
ORDER BY FARM_FINGERPRINT(CONCAT(@seed, ':', name)), name
`,
  rowSchema: z.object({ name: z.string() }),
});

export const RegistryRowSchema = z.object({
  point: z.string(),
  system: z.string(),
  packages: z.coerce.number(),
  attested: z.coerce.number(),
  verified: z.coerce.number(),
  linked: z.coerce.number(),
  active: z.coerce.number(),
  active_attested: z.coerce.number(),
}) satisfies z.ZodType<RegistryRow>;

export const depsdevRegistryAttestationsQuery = defineBigQueryEndpoint({
  id: "depsdev.bigquery.registry_attestations",
  source: "deps.dev",
  dataset: `${DEPSDEV_DATASET}.PackageVersions`,
  description: "Whole-registry Sigstore attestation counts per quarter anchor and at the snapshot instant.",
  sql: `
WITH releases AS (
  SELECT
    System AS system,
    Name AS name,
    UpstreamPublishedAt AS t,
    ARRAY_LENGTH(Attestations) > 0 AS attested,
    ARRAY_LENGTH(Attestations) > 0 AND NOT EXISTS (SELECT 1 FROM UNNEST(Attestations) a WHERE NOT IFNULL(a.Verified, FALSE)) AS verified,
    EXISTS (SELECT 1 FROM UNNEST(Attestations) a WHERE IFNULL(a.SourceRepository, '') != '' AND IFNULL(a.Commit, '') != '') AS linked
  FROM \`${DEPSDEV_DATASET}.PackageVersions\`
  WHERE SnapshotAt = TIMESTAMP(@snapshot)
    AND System IN UNNEST(@systems)
    AND VersionInfo.IsRelease
    AND UpstreamPublishedAt IS NOT NULL
),
points AS (
  SELECT p.label, TIMESTAMP(p.until) AS boundary FROM UNNEST(@points) AS p
),
anchors AS (
  SELECT
    points.label,
    points.boundary,
    releases.system,
    releases.name,
    ARRAY_AGG(STRUCT(releases.t, releases.attested, releases.verified, releases.linked) ORDER BY releases.t DESC LIMIT 1)[OFFSET(0)] AS newest
  FROM releases
  JOIN points ON releases.t <= points.boundary
  GROUP BY 1, 2, 3, 4
)
SELECT
  label AS point,
  system,
  COUNT(*) AS packages,
  COUNTIF(newest.attested) AS attested,
  COUNTIF(newest.verified) AS verified,
  COUNTIF(newest.linked) AS linked,
  COUNTIF(newest.t >= TIMESTAMP(DATETIME_SUB(DATETIME(boundary), INTERVAL @months MONTH))) AS active,
  COUNTIF(newest.attested AND newest.t >= TIMESTAMP(DATETIME_SUB(DATETIME(boundary), INTERVAL @months MONTH))) AS active_attested
FROM anchors
GROUP BY 1, 2
ORDER BY 1, 2
`,
  rowSchema: RegistryRowSchema,
});
