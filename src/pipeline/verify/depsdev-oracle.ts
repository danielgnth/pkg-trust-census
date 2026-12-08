/**
 * Optional external oracle for `verify --depsdev`: compares our latest-release Sigstore
 * evidence against `api.deps.dev/v3` for every ecosystem whose plug-in declares a
 * `depsdev` mapping. The caller passes a client over the dated oracle cache, never the
 * snapshot's own, so a live cross-check never adds to the frozen census responses. Not imported by `index.ts`, so the verifier itself shares no modules with
 * `src/adapters/` or `src/core/`; `runVerify` only receives the resulting function.
 */

import { allPlugins } from "../../adapters/index.ts";
import { LiveCachingPort, type HttpClient } from "../../http/client.ts";
import { depsdevVersion } from "../../providers/depsdev.ts";
import type { PackageRecord, SignalPoint } from "../../types.ts";
import type { DepsdevCheck, DepsdevComparisonRow, ExternalOracle } from "./types.ts";

export function depsdevOracle(http: HttpClient, onProgress?: (msg: string) => void): ExternalOracle {
  return (packages, signals) => runDepsdevOracleCheck(packages, signals, http, onProgress);
}

async function runDepsdevOracleCheck(
  packages: readonly PackageRecord[],
  signals: readonly SignalPoint[],
  http: HttpClient,
  onProgress?: (msg: string) => void,
): Promise<DepsdevCheck> {
  const port = new LiveCachingPort(http);
  const rows: DepsdevComparisonRow[] = [];
  const disagreements: string[] = [];

  const sigMap = new Map<string, SignalPoint>();
  for (const s of signals) {
    if (s.scope === "release" && s.isLatest && s.signal === "source_named") {
      sigMap.set(`${s.ecosystem}/${s.package}@${s.version}`, s);
    }
  }

  for (const plugin of allPlugins()) {
    const cfg = plugin.depsdev;
    if (!cfg) continue;
    const eco = plugin.id;
    const pkgs = packages.filter(
      (p) => p.ecosystem === eco && p.notPackage === null && p.latestVersion !== null,
    );
    if (pkgs.length === 0) continue;

    const row: DepsdevComparisonRow = {
      ecosystem: eco,
      releasesChecked: pkgs.length,
      oursAttested: 0,
      depsdevAttested: 0,
      depsdevVerified: 0,
      depsdevRepoAndCommit: 0,
      agreedBoth: 0,
      oursOnly: 0,
      depsdevOnly: 0,
      notInDepsdev: 0,
    };

    // Every request is issued at once; the client's host limiter paces them to the declared
    // `api.deps.dev` policy (`DEPSDEV_HOSTS`). Results are folded in package order below, so
    // the row counts and the disagreement list do not depend on response timing.
    let done = 0;
    const responses = await Promise.all(
      pkgs.map(async (p) => {
        const res = await port.read(
          depsdevVersion,
          { system: cfg.system.toLowerCase(), package: p.package, version: p.latestVersion! },
          { ecosystem: eco, package: p.package },
        );
        if (++done % 100 === 0) onProgress?.(`[deps.dev] ${eco}: ${done}/${pkgs.length}`);
        return res;
      }),
    );

    for (const [i, p] of pkgs.entries()) {
      const version = p.latestVersion!;
      const s = sigMap.get(`${eco}/${p.package}@${version}`);
      const ours = Boolean(s?.details?.hasSignedBundle);
      if (ours) row.oursAttested++;

      const res = responses[i]!;
      if (!res.ok || !res.data) {
        row.notInDepsdev++;
        continue;
      }
      const att = res.data.attestations ?? [];
      const theirs = att.length > 0;
      if (theirs) row.depsdevAttested++;
      if (theirs && att.every((a) => a.verified)) row.depsdevVerified++;
      if (att.some((a) => a.sourceRepository && a.commit)) row.depsdevRepoAndCommit++;
      if (ours && theirs) row.agreedBoth++;
      if (cfg.compareSigstore) {
        if (ours && !theirs) {
          row.oursOnly++;
          disagreements.push(`${eco} ${p.package}@${version}: ours attested, deps.dev none`);
        } else if (!ours && theirs) {
          row.depsdevOnly++;
          disagreements.push(`${eco} ${p.package}@${version}: deps.dev attested, ours none`);
        }
      }
    }
    rows.push(row);
  }

  await http.flush();
  return { rows, disagreements };
}
