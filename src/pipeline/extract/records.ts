/** Turning one extracted (or failed) package into its persisted rows, in a stable order. */

import type { EcosystemId, ExtractedPackage, PackageRecord, SignalPoint } from "../../types.ts";
import { readGzipJsonl, readJsonl } from "../shared/files.ts";
import { packagesJsonlPath, signalsJsonlGzPath } from "../shared/paths.ts";
import { byCodepoint } from "../shared/util.ts";
import type { SampledPackage } from "../shared/sample.ts";

/** `extracted` is null when extraction threw; `extractError` then says why. */
export function packageRecord(
  item: SampledPackage,
  extracted: ExtractedPackage | null,
  errors: { fetchError: string | null; extractError: string | null },
): PackageRecord {
  return {
    ecosystem: item.candidate.ecosystem,
    package: item.candidate.name,
    layers: item.layers,
    topRank: item.topRank,
    randomRank: item.randomRank,
    topRankFrame: item.topRankFrame,
    downloadCount: item.downloadCount,
    dependentCount: item.dependentCount,
    latestVersion: extracted?.latestVersion ?? null,
    latestPublishDate: extracted?.latestPublishDate ?? null,
    keptVersionCount: extracted?.keptVersions.length ?? 0,
    notPackage: extracted?.notPackage ?? null,
    fetchError: errors.fetchError,
    extractError: errors.extractError,
  };
}

export const comparePackages = (a: PackageRecord, b: PackageRecord): number =>
  byCodepoint(a.ecosystem, b.ecosystem) || byCodepoint(a.package, b.package);

export const compareSignals = (a: SignalPoint, b: SignalPoint): number =>
  byCodepoint(a.ecosystem, b.ecosystem) ||
  byCodepoint(a.package, b.package) ||
  byCodepoint(a.scope, b.scope) ||
  byCodepoint(a.version ?? "", b.version ?? "") ||
  byCodepoint(a.signal, b.signal);

/** The previous extract's rows for every ecosystem not in `extracting` (none on a first extract). */
export async function previousRows(
  snapshotId: string,
  extracting: ReadonlySet<EcosystemId>,
): Promise<{ packages: PackageRecord[]; signals: SignalPoint[] }> {
  const path = packagesJsonlPath(snapshotId);
  if (!(await Bun.file(path).exists())) return { packages: [], signals: [] };
  const other = (r: { ecosystem: EcosystemId }) => !extracting.has(r.ecosystem);
  const packages = (await readJsonl<PackageRecord>(path)).filter(other);
  if (packages.length === 0) return { packages, signals: [] };
  const signals = (await readGzipJsonl<SignalPoint>(signalsJsonlGzPath(snapshotId))).filter(other);
  return { packages, signals };
}
