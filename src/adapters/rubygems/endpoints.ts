import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.ts";
import { decodeFulcioCert, SourceClaimSchema } from "../../core/wire.ts";
import { parseRubygemsVersionPageHtml } from "./helpers.ts";

export const GemVersionSchema = z.looseObject({
  number: z.string(),
  platform: z.string().optional(),
  created_at: z.string(),
  prerelease: z.boolean().optional(),
  metadata: z.record(z.string(), z.string()).optional(),
});
export type GemVersion = z.output<typeof GemVersionSchema>;

export const rubygemsVersions = defineEndpoint({
  id: "rubygems.versions",
  source: "rubygems",
  method: "GET",
  urlTemplate: "https://rubygems.org/api/v1/versions/{gem}.json",
  wireFormat: "json",
  schema: z.array(GemVersionSchema),
  request: (p: { gem: string }) => ({
    url: `https://rubygems.org/api/v1/versions/${encodeURIComponent(p.gem)}.json`,
  }),
});

export const rubygemsGemInfo = defineEndpoint({
  id: "rubygems.gem_info",
  source: "rubygems",
  method: "GET",
  urlTemplate: "https://rubygems.org/api/v1/gems/{gem}.json",
  wireFormat: "json",
  schema: z.looseObject({
    version: z.string().optional(),
  }),
  request: (p: { gem: string }) => ({
    url: `https://rubygems.org/api/v1/gems/${encodeURIComponent(p.gem)}.json`,
  }),
});

export const RubygemsBundleSchema = z.looseObject({
  verificationMaterial: z
    .looseObject({
      tlogEntries: z
        .array(
          z.looseObject({
            logIndex: z.union([z.string(), z.number()]).optional(),
          }),
        )
        .optional(),
      certificate: z
        .looseObject({
          rawBytes: z.string().optional(),
        })
        .optional(),
      x509CertificateChain: z
        .looseObject({
          certificates: z
            .array(
              z.looseObject({
                rawBytes: z.string().optional(),
              }),
            )
            .optional(),
        })
        .optional(),
    })
    .optional(),
  dsseEnvelope: z
    .looseObject({
      payload: z.string().optional(),
    })
    .optional(),
});
export type RubygemsSigstoreBundle = z.output<typeof RubygemsBundleSchema>;

export const rubygemsAttestations = defineEndpoint({
  id: "rubygems.attestations",
  source: "rubygems",
  method: "GET",
  urlTemplate: "https://rubygems.org/api/v1/attestations/{gem}-{version}{platform}.json",
  wireFormat: "json",
  schema: z.array(RubygemsBundleSchema),
  decoders: {
    fulcio: {
      description: "Fulcio X.509 DER certificate extensions (OIDs 1.3.6.1.4.1.57264.1.9/12/13/18)",
      schema: SourceClaimSchema,
      decode: decodeFulcioCert,
    },
  },
  request: (p: { gem: string; version: string; platformSuffix: string }) => ({
    url: `https://rubygems.org/api/v1/attestations/${encodeURIComponent(p.gem)}-${encodeURIComponent(p.version)}${p.platformSuffix}.json`,
  }),
});

export const rubygemsVersionPage = defineEndpoint({
  id: "rubygems.version_page",
  source: "rubygems",
  method: "GET",
  urlTemplate: "https://rubygems.org/gems/{gem}/versions/{version}{platform}",
  wireFormat: "html",
  wireNote:
    'Verifies RubyGems version-page HTML landmarks, then parses the "Pushed by" section (/profiles/* -> user, alt="GitHub" -> trusted_publisher, absent -> null).',
  wireProject: parseRubygemsVersionPageHtml,
  schema: z.object({
    pushedBy: z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("user") }),
        z.object({ kind: z.literal("trusted_publisher"), name: z.string() }),
      ])
      .nullable(),
  }),
  request: (p: { gem: string; version: string; platformSuffix: string }) => ({
    url: `https://rubygems.org/gems/${encodeURIComponent(p.gem)}/versions/${encodeURIComponent(p.version)}${p.platformSuffix}`,
    headers: { Accept: "text/html" },
  }),
});
