/**
 * Layer-2 open-standard cryptographic envelope decoders:
 *  - Sigstore Fulcio X.509 DER certificate extensions (OIDs 1.3.6.1.4.1.57264.1.*)
 *  - in-toto DSSE SLSA v1.0 & v0.2 provenance statements
 *  - in-toto statement predicateType inspection
 *
 * Registry-specific wire formats (XML, HTML, plain-text listings) live in each
 * ecosystem's `src/adapters/<ecosystem>/helpers.ts`.
 */

import { z } from "zod";
import type { SourceClaim } from "../types.ts";

export class WireParseError extends Error {
  constructor(endpointId: string, detail: string) {
    super(`wire parse failed for ${endpointId}: ${detail}`);
    this.name = "WireParseError";
  }
}

export const SourceClaimSchema = z.object({
  repository: z.string().nullable(),
  commit: z.string().nullable(),
  workflow: z.string().nullable(),
});

export function namesRepositoryAndCommit(claim: SourceClaim | null | undefined): boolean {
  return Boolean(claim?.repository && claim.commit);
}

// ---------------------------------------------------------------------------
// 1. Fulcio X.509 DER Certificate Extensions (OIDs 1.3.6.1.4.1.57264.1.*)
// ---------------------------------------------------------------------------

/** 1.3.6.1.4.1.57264.1.{n}: .9 Build Signer URI, .12 Source Repo URI, .13 Source Repo Digest, .18 Build Config URI */
const fulcioOid = (n: number): number[] => [0x06, 0x0a, 0x2b, 0x06, 0x01, 0x04, 0x01, 0x83, 0xbf, 0x30, 0x01, n];
const BUILD_SIGNER_URI = fulcioOid(0x09);
const SOURCE_REPOSITORY_URI = fulcioOid(0x0c);
const SOURCE_REPOSITORY_DIGEST = fulcioOid(0x0d);
const BUILD_CONFIG_URI = fulcioOid(0x12);

/**
 * Extracts repository, commit, and workflow claims from a base64-encoded DER X.509 certificate.
 * Returns `null` when `derBase64` is absent or is not a valid ASN.1 SEQUENCE (`0x30`).
 */
export function decodeFulcioCert(derBase64: string | null | undefined): SourceClaim | null {
  if (!derBase64) return null;
  let der: Uint8Array;
  try {
    der = Uint8Array.from(Buffer.from(derBase64, "base64"));
  } catch {
    return null;
  }
  if (der.length === 0 || der[0] !== 0x30) return null;
  return {
    repository: readFulcioUtf8Extension(der, SOURCE_REPOSITORY_URI),
    commit: readFulcioUtf8Extension(der, SOURCE_REPOSITORY_DIGEST),
    workflow:
      readFulcioUtf8Extension(der, BUILD_CONFIG_URI) ??
      readFulcioUtf8Extension(der, BUILD_SIGNER_URI),
  };
}

function readFulcioUtf8Extension(der: Uint8Array, oid: readonly number[]): string | null {
  const at = findBytes(der, oid);
  if (at === -1) return null;
  let i = at + oid.length;
  if (der[i] === 0x01) i += 2 + der[i + 1]!; // optional critical BOOLEAN
  if (der[i] !== 0x04) return null; // OCTET STRING wrapper
  const outer = readAsn1Length(der, i + 1);
  if (!outer) return null;
  i = outer.start;
  if (der[i] !== 0x0c) return null; // UTF8String value (Fulcio v2)
  const inner = readAsn1Length(der, i + 1);
  if (!inner || inner.start + inner.length > der.length) return null; // truncated certificate
  return new TextDecoder().decode(der.subarray(inner.start, inner.start + inner.length));
}

function readAsn1Length(der: Uint8Array, i: number): { length: number; start: number } | null {
  const first = der[i];
  if (first === undefined) return null;
  if (first < 0x80) return { length: first, start: i + 1 };
  const n = first & 0x7f;
  if (n === 0 || n > 3 || i + n >= der.length) return null;
  let length = 0;
  for (let k = 1; k <= n; k++) length = (length << 8) | der[i + k]!;
  return { length, start: i + 1 + n };
}

function findBytes(haystack: Uint8Array, needle: readonly number[]): number {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// 2. DSSE in-toto SLSA Provenance Statement (v1.0 & v0.2)
// ---------------------------------------------------------------------------

/** Decodes a base64 DSSE payload carrying an SLSA v1 or v0.2 provenance statement. */
export function decodeSlsaPayload(payloadBase64: string | null | undefined): SourceClaim | null {
  if (!payloadBase64) return null;
  let statement: { predicate?: Record<string, any> } | null = null;
  try {
    statement = JSON.parse(Buffer.from(payloadBase64, "base64").toString("utf8"));
  } catch {
    return null;
  }
  const p = statement?.predicate;
  if (!p || typeof p !== "object") return null;
  const params = p.buildDefinition?.externalParameters ?? {};
  const dep = p.buildDefinition?.resolvedDependencies?.[0] ?? p.materials?.[0];
  const config = p.invocation?.configSource;
  const uri: string | undefined = dep?.uri ?? config?.uri;
  const repoFromUri = typeof uri === "string" ? uri.replace(/^git\+/, "").replace(/@[^@]*$/, "") : null;
  const commit: string | null =
    dep?.digest?.gitCommit ?? dep?.digest?.sha1 ?? config?.digest?.sha1 ?? null;
  const wf = params.workflow;
  const workflow: string | null = wf?.path
    ? `${wf.path}${wf.ref ? `@${wf.ref}` : ""}`
    : (config?.entryPoint ?? params.entryPoint ?? null);
  return {
    repository: typeof wf?.repository === "string" ? wf.repository : repoFromUri,
    commit: typeof commit === "string" ? commit : null,
    workflow: typeof workflow === "string" ? workflow : null,
  };
}

/** Decodes an in-toto statement's `predicateType` from base64 JSON. */
export function decodeInTotoStatement(
  statementBase64: string | null | undefined,
): { predicateType: string | null } | null {
  if (!statementBase64) return null;
  try {
    const parsed = JSON.parse(Buffer.from(statementBase64, "base64").toString("utf8"));
    return {
      predicateType: typeof parsed?.predicateType === "string" ? parsed.predicateType : null,
    };
  } catch {
    return null;
  }
}
