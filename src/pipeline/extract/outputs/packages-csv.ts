import type { PackageRecord } from "../../../types.ts";
import { defineCsv } from "../../shared/csv.ts";

/** `packages.csv`: `packages.jsonl` as a table, one row per sampled package. */
export const packagesCsv = defineCsv<PackageRecord>({
  file: "packages.csv",
  description: "One sampled package: its layers, ranks, latest release, kept versions, and any fetch or extract error.",
  format: "plain",
  columns: [
    ["ecosystem", (r) => r.ecosystem],
    ["package", (r) => r.package],
    ["layers", (r) => r.layers.join(" ")],
    ["top_rank", (r) => r.topRank],
    ["random_rank", (r) => r.randomRank],
    ["top_rank_frame", (r) => r.topRankFrame],
    ["download_count", (r) => r.downloadCount],
    ["dependent_count", (r) => r.dependentCount],
    ["latest_version", (r) => r.latestVersion],
    ["latest_publish_date", (r) => r.latestPublishDate],
    ["kept_versions", (r) => r.keptVersionCount],
    ["not_package", (r) => r.notPackage],
    ["fetch_error", (r) => r.fetchError],
    ["extract_error", (r) => r.extractError],
  ],
});
