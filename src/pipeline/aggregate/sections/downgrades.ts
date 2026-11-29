import { getPlugin } from "../../../adapters/index.ts";
import { tallyCounts } from "../../../core/stats.ts";
import { TRUST_LEVELS, type TrustDowngradeCell } from "../../../types.ts";
import { count } from "../../shared/util.ts";
import type { LayerInput } from "../input.ts";

/**
 * Latest releases with weaker trust evidence than an earlier release, per ecosystem whose plug-in
 * keeps a trust history; with the transitions seen and the latest releases' evidence levels.
 */
export function trustDowngrades(input: LayerInput): TrustDowngradeCell[] {
  const all = input.packageLevel.filter((s) => s.signal === "trust_downgrade");
  return input.present.flatMap((ecosystem) => {
    const history = getPlugin(ecosystem).trustHistory;
    const rows = all.filter((s) => s.ecosystem === ecosystem);
    if (history.scope === null || rows.length === 0) return [];

    const transitions: Record<string, number> = {};
    for (const s of rows.filter((x) => x.value === "true")) {
      const key = `${s.details?.priorLevel} → ${s.details?.latestLevel}`;
      transitions[key] = (transitions[key] ?? 0) + 1;
    }
    const latestLevels = Object.fromEntries(
      TRUST_LEVELS.map((l) => [l, count(rows, (s) => s.details?.latestLevel === l)]).filter(([, c]) => Number(c) > 0),
    );
    return [
      {
        ecosystem,
        withPriorEvidence: count(rows, (s) => Boolean(s.details?.priorLevel && s.details.priorLevel !== "none")),
        scope: history.scope,
        latestLevels,
        transitions,
        ...tallyCounts(rows.map((s) => s.value)),
      },
    ];
  });
}
