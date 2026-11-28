/**
 * Trust downgrade: does a package's latest release carry weaker trust evidence than a release
 * published before it? The rule generalises pnpm's `trustPolicy: no-downgrade` (source
 * `pnpmTrustChecks`, `failIfTrustDowngraded`) to the paper's ladder, which combines trusted
 * publishing with the signed-claim strength (src/extract/claims.ts):
 *
 *   none < signed < source named < trusted publisher (unsigned) < trusted publisher with source named < staged publish
 *
 * - "trusted publisher with source named" needs the signed source claim too, as pnpm's trusted
 *   publisher needs provenance (`getTrustEvidence`); "staged publish" is npm's `_npmUser.approver`;
 * - "trusted publisher (unsigned)" is crates.io's registry record (`trustpub_data`), which signs
 *   nothing. No ecosystem has both it and a signed level, so its place next to them never decides
 *   a comparison;
 * - "before" is by publish date, not version order;
 * - for a stable release, pre-releases are left out of the history it is compared with.
 *
 * It needs every release's evidence. `TRUST_HISTORY` says per ecosystem how much of the history
 * the cache holds; where it holds only the stored releases (Maven), a downgrade found is real but
 * the share is a lower bound.
 */

import type { EcosystemId } from "../types.ts";

export const TRUST_LEVELS = ["none", "signed", "source_named", "trusted_publisher", "trusted_publisher_source", "staged_publish"] as const;
export type TrustLevel = (typeof TRUST_LEVELS)[number];

/** Which releases each ecosystem's trust history is read from; absent: not computed, with the reason. */
export const TRUST_HISTORY: Record<EcosystemId, { scope: "all releases" | "stored releases"; levels: TrustLevel[] } | { scope: null; why: string }> = {
  npm: { scope: "all releases", levels: ["none", "signed", "source_named", "trusted_publisher_source", "staged_publish"] },
  pypi: { scope: "all releases", levels: ["none", "signed", "trusted_publisher_source"] },
  rubygems: { scope: "all releases", levels: ["none", "signed", "trusted_publisher_source"] },
  crates: { scope: "all releases", levels: ["none", "trusted_publisher"] },
  maven: { scope: "stored releases", levels: ["none", "signed", "source_named"] },
  go: { scope: null, why: "one level only: modules carry no signature and no publisher identity (the checksum database records every version alike)" },
  packagist: { scope: null, why: "one level only: nothing is signed and nothing is uploaded" },
};

export interface TrustRelease {
  version: string;
  publishedAt: string | null;
  prerelease: boolean;
  evidence: TrustLevel;
}

/** The latest release's evidence against the strongest evidence published before it. */
export interface TrustHistory {
  latest: TrustLevel;
  /** Strongest evidence among earlier releases; `none` when none had any. */
  prior: TrustLevel;
  /** The earliest-published release carrying `prior`, when `prior` is not `none`. */
  priorVersion: string | null;
}

const rank = (l: TrustLevel) => TRUST_LEVELS.indexOf(l);

export function isDowngrade(t: Pick<TrustHistory, "latest" | "prior">): boolean {
  return rank(t.prior) > rank(t.latest);
}

/** The stronger of two levels. */
export function strongest(a: TrustLevel, b: TrustLevel): TrustLevel {
  return rank(a) >= rank(b) ? a : b;
}

/**
 * Null when the latest release is unknown or undated: pnpm cannot order its history either.
 * With `asOf`, releases published after the snapshot instant are left out of the history (the cache
 * holds the evidence of those up to it); the latest release itself always counts, even when it was
 * published between the snapshot instant and the fetch.
 */
export function trustHistory(releases: TrustRelease[], latestVersion: string | null, asOf?: Date): TrustHistory | null {
  const latest = releases.find((r) => r.version === latestVersion);
  const at = latest?.publishedAt ? Date.parse(latest.publishedAt) : NaN;
  if (!latest || !Number.isFinite(at)) return null;
  const until = Math.min(at, asOf?.getTime() ?? Number.POSITIVE_INFINITY);

  let prior: TrustRelease | null = null;
  for (const r of releases) {
    if (r === latest || r.evidence === "none" || (!latest.prerelease && r.prerelease)) continue;
    const t = r.publishedAt ? Date.parse(r.publishedAt) : NaN;
    if (!(t < at && t <= until)) continue;
    const better = !prior || rank(r.evidence) > rank(prior.evidence) || (r.evidence === prior.evidence && t < Date.parse(prior.publishedAt!));
    if (better) prior = r;
  }
  return { latest: latest.evidence, prior: prior?.evidence ?? "none", priorVersion: prior?.version ?? null };
}
