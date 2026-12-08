import type { TrustLevel } from "../../types.ts";
import type { NpmVersionManifest } from "./endpoints.ts";

export const NPM_BULK_DOWNLOADS_LIMIT = 128;

export const NPM_NO_RELEASE_LEFT =
  "npm removed every release; only its security holding package (0.0.1-security) is left";

/** A packument with an empty `versions` map: unpublished, with no security holding package. */
export const NPM_NO_VERSIONS = "npm lists no published versions";

/** Why a packument's version list holds no real release, or null when it holds one. */
export function npmNoReleaseReason(versions: readonly string[]): string | null {
  if (versions.length === 0) return NPM_NO_VERSIONS;
  return versions.every(isNpmSecurityPlaceholder) ? NPM_NO_RELEASE_LEFT : null;
}

export function npmPackumentUrl(name: string): string {
  return `https://registry.npmjs.org/${name.replace("/", "%2F")}`;
}

export function isNpmSecurityPlaceholder(version: string): boolean {
  return /^0\.0\.1-security(\.\d+)?$/.test(version);
}

export function npmTrustEvidence(m: NpmVersionManifest): TrustLevel {
  if (m._npmUser?.approver) return "staged_publish";
  const att = m.dist?.attestations;
  const slsa = att?.provenance?.predicateType?.includes("slsa.dev/provenance") ?? false;
  if (m._npmUser?.trustedPublisher && slsa) return "trusted_publisher_source";
  if (slsa) return "source_named";
  if (att?.url) return "signed";
  return "none";
}

/** deps.dev system name for this ecosystem (REST API, BigQuery `System`). */
export const DEPSDEV_SYSTEM = "NPM";
