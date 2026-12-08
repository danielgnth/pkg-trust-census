/**
 * Registry-agnostic quarter-anchor selection, temporal cutoffs, and SemVer RFC 2.0 helper.
 * Ecosystem-specific version schemes (PEP 440, Maven, Composer) live in `src/adapters/<eco>/helpers.ts`.
 * All temporal calculations take an explicit `asOf` Date (never `Date.now()`).
 */

import semver from "semver";
import type { ExtractedVersionSummary } from "../types.ts";

export const BACKFILL_START = "2024-01-01T00:00:00Z";
export const ACTIVITY_MONTHS = 36;

/**
 * `asOf` moved by `months` calendar months, the day clamped to the target month's last day
 * (`2028-02-29` - 36 months = `2025-02-28`), as BigQuery's `DATETIME_SUB` does.
 * `setUTCMonth` alone rolls over instead (`2025-03-01`).
 */
export function addUtcMonths(at: Date, months: number): Date {
  const d = new Date(at);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

export function activityWindowStart(asOf: Date): Date {
  return addUtcMonths(asOf, -ACTIVITY_MONTHS);
}

export interface VersionLike {
  version: string;
  publishedAt: string | null;
  prerelease?: boolean;
  yanked?: boolean;
}

export interface KeptVersion<T extends VersionLike> {
  record: T;
  isLatest: boolean;
  quarterAnchors: string[];
}

/** The `ExtractedPackage.keptVersions` summary of a plug-in's kept versions. */
export function keptVersionSummaries(kept: readonly KeptVersion<VersionLike>[]): ExtractedVersionSummary[] {
  return kept.map((k) => ({
    version: k.record.version,
    publishedAt: k.record.publishedAt,
    isLatest: k.isLatest,
    quarterAnchors: k.quarterAnchors,
  }));
}

/** Quarter boundaries from `2024Q1` up to `until`, where each boundary is the quarter's close. */
export function quarterBoundaries(until: Date): Array<{ label: string; at: Date }> {
  const out: Array<{ label: string; at: Date }> = [];
  const start = new Date(BACKFILL_START);
  let year = start.getUTCFullYear();
  let q = 1;

  while (true) {
    const at = new Date(Date.UTC(year, q * 3, 1));
    if (at > until) break;
    out.push({ label: `${year}Q${q}`, at });
    if (++q > 4) {
      q = 1;
      year++;
    }
  }
  return out;
}

/** Maps each completed quarter to the newest release published at or before its boundary. */
export function selectQuarterAnchors<T extends VersionLike>(
  versions: readonly T[],
  until: Date,
): Map<string, T> {
  const dated = versions
    .filter((v): v is T & { publishedAt: string } => Boolean(v.publishedAt))
    .map((v) => ({ v, t: Date.parse(v.publishedAt) }))
    .filter(({ t }) => Number.isFinite(t))
    .sort((a, b) => a.t - b.t);

  const anchors = new Map<string, T>();
  if (dated.length === 0) return anchors;

  for (const { label, at } of quarterBoundaries(until)) {
    const cutoff = at.getTime();
    let chosen: T | null = null;
    for (const { v, t } of dated) {
      if (t <= cutoff) chosen = v;
      else break;
    }
    if (chosen) anchors.set(label, chosen);
  }
  return anchors;
}

/** Inverse map: `version -> sorted quarter labels` (e.g. `["2024Q1", "2024Q2"]`). */
export function anchorLabelsByVersion<T extends VersionLike>(
  anchors: Map<string, T>,
): Map<string, string[]> {
  const byVersion = new Map<string, string[]>();
  for (const [label, v] of anchors) {
    const list = byVersion.get(v.version) ?? [];
    list.push(label);
    byVersion.set(v.version, list);
  }
  return new Map([...byVersion].map(([k, v]) => [k, v.sort()]));
}

/**
 * Selects the releases retained for signal extraction: the current (`latest`) release plus
 * the anchor release for each completed quarter since `2024Q1`.
 */
export function selectKeptVersions<T extends VersionLike>(
  records: readonly T[],
  preferredLatest: string | null,
  asOf: Date,
): KeptVersion<T>[] {
  const eligible = records.filter((r) => !r.prerelease && !r.yanked);
  const labels = anchorLabelsByVersion(selectQuarterAnchors(eligible, asOf));

  const knownLatest =
    preferredLatest != null && records.some((r) => r.version === preferredLatest)
      ? preferredLatest
      : null;
  const latestVersion =
    knownLatest ??
    newestByDate(eligible)?.version ??
    newestByDate(records.filter((r) => !r.yanked))?.version ??
    null;

  return records
    .filter((r) => r.version === latestVersion || labels.has(r.version))
    .sort((a, b) => dateSortKey(a.publishedAt) - dateSortKey(b.publishedAt))
    .map((record) => ({
      record,
      isLatest: record.version === latestVersion,
      quarterAnchors: labels.get(record.version) ?? [],
    }));
}

function newestByDate<T extends VersionLike>(records: readonly T[]): T | undefined {
  return [...records]
    .filter((r) => r.publishedAt && Number.isFinite(Date.parse(r.publishedAt)))
    .sort((a, b) => dateSortKey(b.publishedAt) - dateSortKey(a.publishedAt))[0];
}

function dateSortKey(iso: string | null): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
}

/** The item with the earliest valid timestamp (the first one on a tie) and that time as ISO-8601. */
export function earliestOf<T>(
  items: Iterable<T>,
  timeOf: (item: T) => string | null | undefined,
): { item: T; at: string } | null {
  let best: { item: T; ms: number } | null = null;
  for (const item of items) {
    const ts = timeOf(item);
    const ms = ts ? Date.parse(ts) : NaN;
    if (Number.isFinite(ms) && (!best || ms < best.ms)) best = { item, ms };
  }
  return best ? { item: best.item, at: new Date(best.ms).toISOString() } : null;
}

/** Latest valid ISO timestamp at or before `asOf`. */
export function newestBefore(times: Iterable<string | null | undefined>, asOf: Date): string | null {
  let best: number | null = null;
  const ceiling = asOf.getTime();
  for (const t of times) {
    const ms = t ? Date.parse(t) : NaN;
    if (Number.isFinite(ms) && ms <= ceiling && (best == null || ms > best)) best = ms;
  }
  return best == null ? null : new Date(best).toISOString();
}

export function isSemverPrerelease(v: string): boolean {
  return semver.prerelease(v) !== null;
}
