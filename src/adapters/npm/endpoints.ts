import { z } from "zod";
import { defineEndpoint, requireHttpsOn } from "../../core/endpoint.ts";
import { decodeSlsaPayload, SourceClaimSchema } from "../../core/wire.ts";
import { npmPackumentUrl } from "./helpers.ts";

export const NpmVersionManifestSchema = z.looseObject({
  deprecated: z.union([z.string(), z.boolean()]).optional(),
  _npmUser: z
    .looseObject({
      name: z.string().optional(),
      trustedPublisher: z
        .looseObject({
          id: z.string().optional(),
          oidcConfigId: z.string().optional(),
        })
        .optional(),
      approver: z.unknown().optional(),
    })
    .optional(),
  dist: z
    .looseObject({
      signatures: z
        .array(
          z.looseObject({
            keyid: z.string().optional(),
            sig: z.string().optional(),
          }),
        )
        .optional(),
      attestations: z
        .looseObject({
          url: z.string().optional(),
          provenance: z
            .looseObject({
              predicateType: z.string().optional(),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),
});
export type NpmVersionManifest = z.output<typeof NpmVersionManifestSchema>;

export const npmPackument = defineEndpoint({
  id: "npm.packument",
  source: "npm",
  method: "GET",
  urlTemplate: "https://registry.npmjs.org/{package}",
  wireFormat: "json",
  acceptStatuses: [200, 404, 400, 405],
  schema: z.looseObject({
    "dist-tags": z.record(z.string(), z.string().nullable().optional()).optional(),
    time: z.record(z.string(), z.unknown()).optional(),
    versions: z.record(z.string(), NpmVersionManifestSchema).optional(),
  }),
  request: (p: { package: string }) => ({
    url: npmPackumentUrl(p.package),
    headers: { Accept: "application/json" },
  }),
});

export const npmAttestations = defineEndpoint({
  id: "npm.attestations",
  source: "npm",
  method: "GET",
  urlTemplate: "https://registry.npmjs.org/-/npm/v1/attestations/{package}@{version}",
  wireFormat: "json",
  schema: z.looseObject({
    attestations: z
      .array(
        z.looseObject({
          predicateType: z.string().optional(),
          bundle: z
            .looseObject({
              dsseEnvelope: z
                .looseObject({
                  payload: z.string().optional(),
                })
                .optional(),
            })
            .optional(),
        }),
      )
      .optional(),
  }),
  decoders: {
    slsa: {
      description: "Base64 DSSE SLSA v1.0 / v0.2 provenance statement",
      schema: SourceClaimSchema,
      decode: decodeSlsaPayload,
    },
  },
  request: (p: { url: string }) => ({ url: requireHttpsOn(p.url, "registry.npmjs.org", "npm.attestations") }),
});

export const npmDownloadsBulk = defineEndpoint({
  id: "npm.downloads_bulk",
  source: "npm",
  method: "GET",
  urlTemplate: "https://api.npmjs.org/downloads/point/last-month/{packages}",
  wireFormat: "json",
  schema: z.record(
    z.string(),
    z
      .looseObject({
        downloads: z.number().optional(),
      })
      .nullable(),
  ),
  request: (p: { names: readonly string[] }) => ({
    url: `https://api.npmjs.org/downloads/point/last-month/${p.names.join(",")}`,
  }),
});

export const npmDownloadsScoped = defineEndpoint({
  id: "npm.downloads_scoped",
  source: "npm",
  method: "GET",
  urlTemplate: "https://api.npmjs.org/downloads/point/last-month/{package}",
  wireFormat: "json",
  schema: z.looseObject({
    downloads: z.number().optional(),
  }),
  request: (p: { package: string }) => ({
    url: `https://api.npmjs.org/downloads/point/last-month/${p.package}`,
  }),
});
