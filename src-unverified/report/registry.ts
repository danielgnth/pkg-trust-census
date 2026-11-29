/**
 * `registry.md` + `registry.csv`: whole-registry Sigstore attestation counts from deps.dev's
 * BigQuery dataset (written by `cli registry`), beside our random-sample estimate.
 */

import { stringify } from "csv-stringify/sync";
import type { EcosystemId, LayerAggregate, RegistryRow, StoredQuery } from "../../src/types.ts";
import type { Ecosystems } from "../shared.ts";
import { intervalText, pctText } from "./format.ts";

export function renderRegistryMarkdown(
  eco: Ecosystems,
  q: StoredQuery<RegistryRow>,
  random: LayerAggregate | null,
  quarters: readonly string[],
  snapshotId: string,
): string {
  const ecosystems = eco.list.filter((m) => m.depsdev).map((m) => m.id);
  const row = (e: EcosystemId, point: string) =>
    q.rows.find((r) => r.system === eco.meta(e).depsdev!.system && r.point === point);
  const fmt = (k: number, n: number) =>
    n ? `${((100 * k) / n).toFixed(1)}% (${k.toLocaleString("en")}/${n.toLocaleString("en")})` : "–";
  const randEst = (e: EcosystemId) => {
    const sig = eco.meta(e).depsdev!.attestationSignal;
    const c = random?.matrix.find((m) => m.ecosystem === e && m.signal === sig);
    return c && c.n ? `${pctText(c.pct)} ${intervalText(c.lo, c.hi)} (n=${c.n})` : "–";
  };

  return [
    `# Whole registry: Sigstore attestations (deps.dev snapshot ${q.depsdevSnapshot?.slice(0, 10)})`,
    "",
    "Aggregated from `bigquery-public-data.deps_dev_v1.PackageVersions` (credit: [deps.dev](https://deps.dev), CC-BY 4.0).",
    "",
    "## Latest release",
    "",
    "| Platform | Packages | Attested | Verified by deps.dev | Names repo + commit | Active packages: attested | Random sample (active): ours |",
    "|---|---:|---:|---:|---:|---:|---:|",
    ...ecosystems.map((e) => {
      const r = row(e, "snapshot");
      if (!r) return `| ${eco.label(e)} | – | – | – | – | – | ${randEst(e)} |`;
      return `| ${eco.label(e)} | ${r.packages.toLocaleString("en")} | ${fmt(r.attested, r.packages)} | ${fmt(r.verified, r.packages)} | ${fmt(r.linked, r.packages)} | ${fmt(r.active_attested, r.active)} | ${randEst(e)} |`;
    }),
    "",
    "## Over time (newest release at quarter end, all packages)",
    "",
    `| Quarter | ${ecosystems.map((e) => eco.label(e)).join(" | ")} |`,
    `|---|${ecosystems.map(() => "---:").join("|")}|`,
    ...quarters.map(
      (label) =>
        `| ${label} | ${ecosystems
          .map((e) => {
            const r = row(e, label);
            return r ? fmt(r.attested, r.packages) : "–";
          })
          .join(" | ")} |`,
    ),
    "",
    `SQL & job metadata: \`data/bigquery/${snapshotId}/attestations.json\` (job \`${q.stats.jobId}\`).`,
    "",
  ].join("\n");
}

export function renderRegistryCsv(q: StoredQuery<RegistryRow>): string {
  return stringify([
    [
      "point",
      "system",
      "packages",
      "attested",
      "verified",
      "linked",
      "active",
      "active_attested",
      "depsdev_snapshot",
    ],
    ...q.rows.map((r) => [
      r.point,
      r.system,
      r.packages,
      r.attested,
      r.verified,
      r.linked,
      r.active,
      r.active_attested,
      q.depsdevSnapshot,
    ]),
  ]);
}