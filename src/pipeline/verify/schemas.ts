/** `endpoints.schema.json` compiled with AJV (Draft 2020-12): one validator per endpoint and decoder. */

import Ajv2020, { type ValidateFunction } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type { ExportedEndpointEntry } from "./types.ts";

export interface CompiledSchemas {
  ajv: Ajv2020;
  registry: Record<string, ExportedEndpointEntry>;
  /** By endpoint id. */
  endpoints: Map<string, ValidateFunction>;
  /** By `<endpoint id>#<decoder>`. */
  decoders: Map<string, ValidateFunction>;
}

export function compileSchemas(registry: Record<string, ExportedEndpointEntry>): CompiledSchemas {
  const ajv = new Ajv2020({ strict: false, allErrors: false });
  addFormats(ajv);
  const endpoints = new Map<string, ValidateFunction>();
  const decoders = new Map<string, ValidateFunction>();
  for (const [id, spec] of Object.entries(registry)) {
    if (spec.kind !== "http" || !spec.jsonSchema) continue;
    endpoints.set(id, ajv.compile(spec.jsonSchema));
    for (const [name, dec] of Object.entries(spec.decoders ?? {})) {
      decoders.set(`${id}#${name}`, ajv.compile(dec.jsonSchema));
    }
  }
  return { ajv, registry, endpoints, decoders };
}
