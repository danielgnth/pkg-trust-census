import type { Validated } from "../../core/endpoint.ts";
import { isSemverPrerelease } from "../../core/versions.ts";
import type { CrateVersion, cratesVersionsPage } from "./endpoints.ts";
import type { CrateVersionRecord } from "./signals.ts";

export const CRATES_RANKING_INITIAL_QUERY = "?sort=recent-downloads&per_page=100";
export const CRATES_VERSIONS_INITIAL_QUERY = "?per_page=100&sort=date";

export function hasStableCrateReleaseAtOrBefore(
  versions: readonly CrateVersion[] | undefined,
  cutoffMs: number,
): boolean {
  return Boolean(
    versions?.some(
      (v) => !v.yanked && !isSemverPrerelease(v.num) && Date.parse(v.created_at) <= cutoffMs,
    ),
  );
}

export function flattenCrateVersionPages(
  pages: ReadonlyArray<Validated<typeof cratesVersionsPage>>,
): CrateVersionRecord[] {
  const records: CrateVersionRecord[] = [];
  // A release published while paging shifts older ones onto the next page, so one can be listed
  // twice; keep its first record, or every signal of it would be emitted twice.
  const seen = new Set<string>();
  for (const page of pages) {
    for (const [indexInPage, raw] of (page.data?.versions ?? []).entries()) {
      if (seen.has(raw.num)) continue;
      seen.add(raw.num);
      records.push({
        version: raw.num,
        publishedAt: raw.created_at,
        prerelease: isSemverPrerelease(raw.num),
        yanked: raw.yanked,
        raw,
        page,
        indexInPage,
      });
    }
  }
  return records;
}
