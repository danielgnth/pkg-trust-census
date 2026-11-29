/** One sample layer's measured packages and their signals, rebuilt from the flat files. */

import type { EcosystemId, PackageRecord, SampleLayer, SignalPoint } from "../../types.ts";

export interface LayerRows {
  layer: SampleLayer;
  packages: PackageRecord[];
  release: SignalPoint[];
  pkg: SignalPoint[];
  /** Release-scope rows of one ecosystem and signal. */
  rel(e: EcosystemId, signal: string): SignalPoint[];
  /** Package-scope rows of one ecosystem and signal. */
  pkgOf(e: EcosystemId, signal: string): SignalPoint[];
}

export const measured = (p: PackageRecord) => p.notPackage === null && p.keptVersionCount > 0 && p.extractError === null;

export function layerRows(layer: SampleLayer, packages: readonly PackageRecord[], signals: readonly SignalPoint[]): LayerRows {
  const mine = packages.filter((p) => p.layers.includes(layer));
  const members = new Set(mine.filter(measured).map((p) => `${p.ecosystem}/${p.package}`));
  const rows = signals.filter((s) => members.has(`${s.ecosystem}/${s.package}`));
  const index = (scope: "release" | "package") => {
    const groups = new Map<string, SignalPoint[]>();
    for (const s of rows) {
      if (s.scope !== scope) continue;
      const k = `${s.ecosystem}|${s.signal}`;
      const g = groups.get(k);
      if (g) g.push(s);
      else groups.set(k, [s]);
    }
    return (e: EcosystemId, signal: string) => groups.get(`${e}|${signal}`) ?? [];
  };
  return {
    layer,
    packages: mine,
    release: rows.filter((s) => s.scope === "release"),
    pkg: rows.filter((s) => s.scope === "package"),
    rel: index("release"),
    pkgOf: index("package"),
  };
}
