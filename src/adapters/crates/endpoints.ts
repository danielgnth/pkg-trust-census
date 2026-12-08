import { z } from "zod";
import { defineEndpoint, requireQuery } from "../../core/endpoint.ts";

export const CrateVersionSchema = z.looseObject({
  num: z.string(),
  created_at: z.string(),
  yanked: z.boolean(),
  trustpub_data: z
    .looseObject({
      provider: z.string().optional(),
      repository: z.string().optional(),
      run_id: z.string().optional(),
      sha: z.string().optional(),
    })
    .nullable()
    .optional(),
});
export type CrateVersion = z.output<typeof CrateVersionSchema>;

export const cratesTopRanking = defineEndpoint({
  id: "crates.top_ranking",
  source: "crates",
  method: "GET",
  urlTemplate: "https://crates.io/api/v1/crates{query}",
  wireFormat: "json",
  schema: z.looseObject({
    crates: z.array(
      z.looseObject({
        name: z.string(),
        downloads: z.number(),
        recent_downloads: z.number().nullable(),
      }),
    ),
    meta: z
      .looseObject({
        next_page: z.string().nullable().optional(),
      })
      .optional(),
  }),
  request: (p: { query: string }) => ({
    url: `https://crates.io/api/v1/crates${requireQuery(p.query, "crates.top_ranking")}`,
  }),
});

export const cratesVersionsPage = defineEndpoint({
  id: "crates.versions_page",
  source: "crates",
  method: "GET",
  urlTemplate: "https://crates.io/api/v1/crates/{crate}/versions{query}",
  wireFormat: "json",
  schema: z.looseObject({
    versions: z.array(CrateVersionSchema),
    meta: z
      .looseObject({
        next_page: z.string().nullable().optional(),
      })
      .optional(),
  }),
  request: (p: { crate: string; query: string }) => ({
    url: `https://crates.io/api/v1/crates/${encodeURIComponent(p.crate)}/versions${requireQuery(p.query, "crates.versions_page")}`,
  }),
});

export const cratesCrateInfo = defineEndpoint({
  id: "crates.crate_info",
  source: "crates",
  method: "GET",
  urlTemplate: "https://crates.io/api/v1/crates/{crate}?include=default_version",
  wireFormat: "json",
  schema: z.looseObject({
    crate: z
      .looseObject({
        default_version: z.string().nullable().optional(),
        repository: z.string().nullable().optional(),
        trustpub_only: z.boolean().nullable().optional(),
      })
      .optional(),
  }),
  request: (p: { crate: string }) => ({
    url: `https://crates.io/api/v1/crates/${encodeURIComponent(p.crate)}?include=default_version`,
  }),
});
