/** Labels and number formatting shared by the report's Markdown files. */

import type { Counts, LaunchMechanism, ReleaseSignalId, TrustLevel } from "../../src/types.ts";

export const SIGNAL_LABEL: Record<ReleaseSignalId, string> = {
  trusted_publishing: "Trusted publishing",
  signed: "Signed",
  source_named: "Source named",
  registry_integrity: "Registry integrity",
  rubygems_mfa_required: "MFA required",
};

export const LAUNCH_LABEL: Record<LaunchMechanism, string> = {
  trusted_publishing: "Trusted publishing",
  signed_claim: "Signed",
  source_named: "Source named",
  token_lockout: "Token lockout",
};

export const TRUST_LEVEL_LABEL: Record<TrustLevel, string> = {
  none: "none",
  signed: "signed",
  source_named: "source named",
  trusted_publisher: "trusted publisher (unsigned)",
  trusted_publisher_source: "trusted publisher + source named",
  staged_publish: "staged publish",
};

export const pctText = (p: number | null): string => (p == null ? "–" : `${Math.round(p * 100)}%`);
export const intervalText = (lo: number | null, hi: number | null): string =>
  lo == null || hi == null ? "" : `[${Math.round(lo * 100)}–${Math.round(hi * 100)}%]`;

export function shareText(c: Counts | undefined, lowerBound = false): string {
  if (!c || c.n === 0) return "–";
  return `${lowerBound && c.u > 0 ? "≥ " : ""}${pctText(c.pct)} ${intervalText(c.lo, c.hi)} (${c.t}/${c.n})`;
}

const Z95 = 1.959964;

/** 95% Wilson score interval (same formula as `src/core/stats.ts`; display only). */
export function wilson(k: number, n: number): [number, number] | null {
  if (n === 0) return null;
  const p = k / n;
  const z2 = Z95 * Z95;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [k === 0 ? 0 : Math.max(0, centre - half), k === n ? 1 : Math.min(1, centre + half)];
}

/** A Markdown table separator: a left-aligned label column and `k` value columns. */
export const rule = (k: number): string => `|---|${Array(k).fill("---").join("|")}|`;
