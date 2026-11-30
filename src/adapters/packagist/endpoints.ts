import { z } from "zod";
import { defineEndpoint, requireHttpsOn } from "../../core/endpoint.ts";

export const packagistPopular = defineEndpoint({
  id: "packagist.popular",
  source: "packagist",
  method: "GET",
  urlTemplate: "https://packagist.org/explore/popular.json?per_page=100",
  wireFormat: "json",
  schema: z.looseObject({
    packages: z.array(
      z.looseObject({
        name: z.string(),
        downloads: z.number(),
      }),
    ),
    next: z.string().nullable().optional(),
  }),
  request: (p: { url: string }) => ({ url: requireHttpsOn(p.url, "packagist.org", "packagist.popular") }),
});

export const packagistPackage = defineEndpoint({
  id: "packagist.package",
  source: "packagist",
  method: "GET",
  urlTemplate: "https://packagist.org/packages/{vendor}/{package}.json",
  wireFormat: "json",
  schema: z.looseObject({
    package: z
      .looseObject({
        versions: z
          .record(
            z.string(),
            z.looseObject({
              time: z.string().optional(),
              "default-branch": z.boolean().optional(),
              source: z
                .looseObject({
                  type: z.string().optional(),
                  url: z.string().optional(),
                  reference: z.string().optional(),
                })
                .nullable()
                .optional(),
            }),
          )
          .optional(),
        repository: z.string().nullable().optional(),
      })
      .optional(),
  }),
  request: (p: { package: string }) => ({
    url: `https://packagist.org/packages/${p.package}.json`,
  }),
});

export const packagistP2 = defineEndpoint({
  id: "packagist.p2",
  source: "packagist",
  method: "GET",
  urlTemplate: "https://repo.packagist.org/p2/{vendor}/{package}.json",
  wireFormat: "json",
  schema: z.looseObject({
    packages: z
      .record(
        z.string(),
        z.array(
          z.looseObject({
            time: z.string().optional(),
          }),
        ),
      )
      .optional(),
  }),
  request: (p: { package: string }) => ({
    url: `https://repo.packagist.org/p2/${p.package}.json`,
  }),
});
