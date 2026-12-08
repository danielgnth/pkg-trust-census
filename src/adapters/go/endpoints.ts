import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.ts";
import {
  escapeGoModulePath,
  goInfoUrl,
  goLatestUrl,
  parseGoSumdbLookupText,
  parseGoVersionListText,
} from "./helpers.ts";

export const GoInfoSchema = z.looseObject({
  Version: z.string(),
  Time: z.string().optional(),
  Origin: z
    .looseObject({
      VCS: z.string().optional(),
      URL: z.string().optional(),
      Ref: z.string().optional(),
      Hash: z.string().optional(),
    })
    .optional(),
});
export type GoInfo = z.output<typeof GoInfoSchema>;

export const goVersionList = defineEndpoint({
  id: "go.version_list",
  source: "go",
  method: "GET",
  urlTemplate: "https://proxy.golang.org/{escapedModule}/@v/list",
  wireFormat: "text",
  wireNote: "Newline-separated list of version tags cached by proxy.golang.org.",
  wireProject: parseGoVersionListText,
  acceptStatuses: [200, 404, 410],
  schema: z.object({ tags: z.array(z.string()) }),
  request: (p: { modulePath: string }) => ({
    url: `https://proxy.golang.org/${escapeGoModulePath(p.modulePath)}/@v/list`,
  }),
});

export const goLatest = defineEndpoint({
  id: "go.latest",
  source: "go",
  method: "GET",
  urlTemplate: "https://proxy.golang.org/{escapedModule}/@latest",
  wireFormat: "json",
  acceptStatuses: [200, 404, 410],
  schema: GoInfoSchema,
  request: (p: { modulePath: string }) => ({
    url: goLatestUrl(p.modulePath),
  }),
});

export const goVersionInfo = defineEndpoint({
  id: "go.version_info",
  source: "go",
  method: "GET",
  urlTemplate: "https://proxy.golang.org/{escapedModule}/@v/{escapedVersion}.info",
  wireFormat: "json",
  acceptStatuses: [200, 404, 410],
  schema: GoInfoSchema,
  request: (p: { modulePath: string; version: string }) => ({
    url: goInfoUrl(p.modulePath, p.version),
  }),
});

export const goSumdbLookup = defineEndpoint({
  id: "go.sumdb_lookup",
  source: "go",
  method: "GET",
  urlTemplate: "https://sum.golang.org/lookup/{escapedModule}@{escapedVersion}",
  wireFormat: "text",
  wireNote: "Signed transparency-log note; first line holds the sum.golang.org record ID.",
  wireProject: parseGoSumdbLookupText,
  acceptStatuses: [200, 404, 410],
  schema: z.object({ treeRecord: z.string().nullable() }),
  request: (p: { modulePath: string; version: string }) => ({
    url: `https://sum.golang.org/lookup/${escapeGoModulePath(p.modulePath)}@${escapeGoModulePath(p.version)}`,
  }),
});
