import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.ts";
import { decodeFulcioCert, SourceClaimSchema } from "../../core/wire.ts";
import {
  mavenArtifactBase,
  mavenJarUrl,
  mavenPomUrl,
  parseMavenDirListingHtml,
  parseMavenMetadataXml,
} from "./helpers.ts";

const HeadHeadersSchema = z.looseObject({
  "last-modified": z.string().optional(),
  "content-length": z.string().optional(),
  etag: z.string().optional(),
});

export const mavenMetadataXml = defineEndpoint({
  id: "maven.metadata_xml",
  source: "maven",
  method: "GET",
  urlTemplate: "https://repo1.maven.org/maven2/{groupPath}/{artifact}/maven-metadata.xml",
  wireFormat: "xml",
  wireNote: "Parses <metadata> XML for <release> and all <version> entries.",
  wireProject: parseMavenMetadataXml,
  schema: z.object({
    release: z.string().nullable(),
    versions: z.array(z.string()),
  }),
  request: (p: { coordinates: string }) => ({
    url: `${mavenArtifactBase(p.coordinates)}/maven-metadata.xml`,
  }),
});

export const mavenDirListing = defineEndpoint({
  id: "maven.dir_listing",
  source: "maven",
  method: "GET",
  urlTemplate: "https://repo1.maven.org/maven2/{groupPath}/{artifact}/",
  wireFormat: "html",
  wireNote: "Parses repository directory listing links and YYYY-MM-DD HH:MM deploy timestamps.",
  wireProject: parseMavenDirListingHtml,
  schema: z.object({
    entries: z.record(z.string(), z.string().nullable()),
  }),
  request: (p: { coordinates: string }) => ({
    url: `${mavenArtifactBase(p.coordinates)}/`,
  }),
});

export const mavenPomHead = defineEndpoint({
  id: "maven.pom_head",
  source: "maven",
  method: "HEAD",
  urlTemplate: "https://repo1.maven.org/maven2/{groupPath}/{artifact}/{version}/{artifact}-{version}.pom",
  wireFormat: "head-headers",
  schema: HeadHeadersSchema,
  request: (p: { coordinates: string; version: string }) => ({
    url: mavenPomUrl(p.coordinates, p.version),
  }),
});

export const mavenPomAscHead = defineEndpoint({
  id: "maven.pom_asc_head",
  source: "maven",
  method: "HEAD",
  urlTemplate: "https://repo1.maven.org/maven2/{groupPath}/{artifact}/{version}/{artifact}-{version}.pom.asc",
  wireFormat: "head-headers",
  schema: HeadHeadersSchema,
  request: (p: { coordinates: string; version: string }) => ({
    url: `${mavenPomUrl(p.coordinates, p.version)}.asc`,
  }),
});

export const mavenJarAscHead = defineEndpoint({
  id: "maven.jar_asc_head",
  source: "maven",
  method: "HEAD",
  urlTemplate: "https://repo1.maven.org/maven2/{groupPath}/{artifact}/{version}/{artifact}-{version}.jar.asc",
  wireFormat: "head-headers",
  schema: HeadHeadersSchema,
  request: (p: { coordinates: string; version: string }) => ({
    url: `${mavenJarUrl(p.coordinates, p.version)}.asc`,
  }),
});

export const mavenJarSlsaHead = defineEndpoint({
  id: "maven.jar_slsa_head",
  source: "maven",
  method: "HEAD",
  urlTemplate: "https://repo1.maven.org/maven2/{groupPath}/{artifact}/{version}/{artifact}-{version}.jar.build.slsa",
  wireFormat: "head-headers",
  schema: HeadHeadersSchema,
  request: (p: { coordinates: string; version: string }) => ({
    url: `${mavenJarUrl(p.coordinates, p.version)}.build.slsa`,
  }),
});

export const mavenPomSigstore = defineEndpoint({
  id: "maven.pom_sigstore",
  source: "maven",
  method: "GET",
  urlTemplate: "https://repo1.maven.org/maven2/{groupPath}/{artifact}/{version}/{artifact}-{version}.pom.sigstore.json",
  wireFormat: "json",
  schema: z.looseObject({
    verificationMaterial: z
      .looseObject({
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
  }),
  decoders: {
    fulcio: {
      description: "Fulcio X.509 DER certificate extensions (OIDs 1.3.6.1.4.1.57264.1.9/12/13/18)",
      schema: SourceClaimSchema,
      decode: decodeFulcioCert,
    },
  },
  request: (p: { coordinates: string; version: string }) => ({
    url: `${mavenPomUrl(p.coordinates, p.version)}.sigstore.json`,
  }),
});
