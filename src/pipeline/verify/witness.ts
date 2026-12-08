/**
 * Witness binding: a release-scoped signal's traces must point at that release (the right npm or
 * Packagist version key, the right Maven, PyPI, npm or RubyGems per-release URL, the right sumdb
 * record). Traces into whole-package listings (`crates.versions_page`, `rubygems.versions`) are
 * bound by the listed record's version in `payloads.ts`, which has the parsed body.
 */

import type { FieldTrace, SignalPoint } from "../../types.ts";
import { parseFieldPathSegments, splitDecoder } from "./fields.ts";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Per-release URLs: the version (URL-encoded, as requested) at a fixed place in the URL. */
const RELEASE_URL: Record<string, (v: string) => RegExp> = {
  "pypi.provenance": (v) => new RegExp(`/${v}/[^/]+/provenance$`),
  "npm.attestations": (v) => new RegExp(`@${v}$`),
  // RubyGems platform gems carry a `-java`, `-arm64-darwin`, ... suffix after the version.
  "rubygems.attestations": (v) => new RegExp(`-${v}(-[^/]+)?\\.json$`),
  "rubygems.version_page": (v) => new RegExp(`/versions/${v}(-[^/]+)?$`),
};

export function checkWitnessVersionBinding(
  s: SignalPoint,
  t: FieldTrace,
  pushErr: (msg: string) => void,
): void {
  if (s.scope !== "release" || !s.version) return;
  let segs: Array<string | number>;
  try {
    segs = parseFieldPathSegments(splitDecoder(t.field).outer);
  } catch {
    return; // reported when the field is resolved (`payloads.ts`)
  }
  if (t.endpointId === "npm.packument" && segs[0] === "versions" && segs[1] !== s.version) {
    pushErr(`${s.ecosystem}/${s.package}@${s.version} ${s.signal}: trace bound to wrong npm version ${String(segs[1])}`);
  }
  if (
    t.endpointId === "packagist.package" &&
    segs[0] === "package" &&
    segs[1] === "versions" &&
    segs[2] !== s.version
  ) {
    pushErr(`${s.ecosystem}/${s.package}@${s.version} ${s.signal}: trace bound to wrong Packagist version ${String(segs[2])}`);
  }
  if (
    t.endpointId === "maven.pom_asc_head" ||
    t.endpointId === "maven.pom_sigstore" ||
    t.endpointId === "maven.jar_asc_head" ||
    t.endpointId === "maven.jar_slsa_head"
  ) {
    if (!t.cacheKey.includes(`/${s.version}/`)) {
      pushErr(`${s.ecosystem}/${s.package}@${s.version} ${s.signal}: Maven probe URL missing /${s.version}/`);
    }
  }
  const releaseUrl = RELEASE_URL[t.endpointId];
  if (releaseUrl) {
    const encoded = escapeRe(encodeURIComponent(s.version));
    const raw = escapeRe(s.version);
    if (!releaseUrl(encoded).test(t.cacheKey) && !releaseUrl(raw).test(t.cacheKey)) {
      pushErr(`${s.ecosystem}/${s.package}@${s.version} ${s.signal}: ${t.endpointId} URL is not for this release (${t.cacheKey})`);
    }
  }
  if (t.endpointId === "go.sumdb_lookup") {
    const escapedVer = s.version.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`);
    if (!t.cacheKey.endsWith(`@${escapedVer}`)) {
      pushErr(`${s.ecosystem}/${s.package}@${s.version} ${s.signal}: sumdb URL mismatch (${t.cacheKey})`);
    }
  }
}
