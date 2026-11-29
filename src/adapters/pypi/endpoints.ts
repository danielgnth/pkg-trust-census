import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.ts";
import { decodeFulcioCert, decodeInTotoStatement, SourceClaimSchema } from "../../core/wire.ts";
import { pypiJsonUrl, pypiSimpleUrl, SIMPLE_ACCEPT } from "./helpers.ts";

export const pypiTopRanking = defineEndpoint({
  id: "pypi.top_ranking",
  source: "pypi",
  method: "GET",
  urlTemplate: "https://raw.githubusercontent.com/hugovk/top-pypi-packages/main/top-pypi-packages.json",
  wireFormat: "json",
  schema: z.looseObject({
    rows: z.array(
      z.looseObject({
        project: z.string(),
        download_count: z.number(),
      }),
    ),
  }),
  request: () => ({
    url: "https://raw.githubusercontent.com/hugovk/top-pypi-packages/main/top-pypi-packages.json",
  }),
});

export const SimpleFileSchema = z.looseObject({
  filename: z.string(),
  provenance: z.string().nullable().optional(),
  "upload-time": z.string().optional(),
  yanked: z.union([z.boolean(), z.string()]).optional(),
});
export type PypiSimpleFile = z.output<typeof SimpleFileSchema>;

export const pypiSimpleIndex = defineEndpoint({
  id: "pypi.simple_index",
  source: "pypi",
  method: "GET",
  urlTemplate: "https://pypi.org/simple/{package}/",
  wireFormat: "json",
  schema: z.looseObject({
    name: z.string().optional(),
    versions: z.array(z.string()).optional(),
    files: z.array(SimpleFileSchema),
  }),
  request: (p: { package: string }) => ({
    url: pypiSimpleUrl(p.package),
    headers: { Accept: SIMPLE_ACCEPT },
  }),
});

export const pypiProjectJson = defineEndpoint({
  id: "pypi.project_json",
  source: "pypi",
  method: "GET",
  urlTemplate: "https://pypi.org/pypi/{package}/json",
  wireFormat: "json",
  schema: z.looseObject({
    info: z
      .looseObject({
        version: z.string().optional(),
      })
      .optional(),
  }),
  request: (p: { package: string }) => ({
    url: pypiJsonUrl(p.package),
  }),
});

const InTotoPredicateSchema = z.object({
  predicateType: z.string().nullable(),
});

export const pypiProvenance = defineEndpoint({
  id: "pypi.provenance",
  source: "pypi",
  method: "GET",
  urlTemplate: "https://pypi.org/integrity/{package}/{version}/{filename}/provenance",
  wireFormat: "json",
  schema: z.looseObject({
    attestation_bundles: z
      .array(
        z.looseObject({
          publisher: z
            .looseObject({
              kind: z.string().optional(),
              repository: z.string().optional(),
              workflow: z.string().optional(),
            })
            .optional(),
          attestations: z
            .array(
              z.looseObject({
                verification_material: z
                  .looseObject({
                    certificate: z.string().optional(),
                  })
                  .optional(),
                envelope: z
                  .looseObject({
                    statement: z.string().optional(),
                  })
                  .optional(),
              }),
            )
            .optional(),
        }),
      )
      .optional(),
  }),
  decoders: {
    fulcio: {
      description: "Fulcio X.509 DER certificate extensions (OIDs 1.3.6.1.4.1.57264.1.9/12/13/18)",
      schema: SourceClaimSchema,
      decode: decodeFulcioCert,
    },
    intoto: {
      description: "Base64 in-toto statement envelope predicateType",
      schema: InTotoPredicateSchema,
      decode: decodeInTotoStatement,
    },
  },
  request: (p: { url: string }) => ({ url: p.url }),
});
