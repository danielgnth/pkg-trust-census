import { getPlugin } from "../../../adapters/index.ts";
import { tallyCounts } from "../../../core/stats.ts";
import { LAUNCH_MECHANISMS, LAUNCH_SIGNAL, type EligibleCell, type SignalPoint } from "../../../types.ts";
import type { LayerInput } from "../input.ts";
import { lockoutRows } from "./activity.ts";

/**
 * Adoption among all latest releases and among those published since the mechanism's GA launch
 * (`RegistryPlugin.launches`), for every mechanism an ecosystem launched.
 */
export function eligible(input: LayerInput): EligibleCell[] {
  const lockout = lockoutRows(input);
  return input.present.flatMap((ecosystem) =>
    LAUNCH_MECHANISMS.flatMap((mechanism) => {
      const launch = getPlugin(ecosystem).launches.find((l) => l.mechanism === mechanism);
      if (!launch) return [];
      const signal = LAUNCH_SIGNAL[mechanism];
      const rows: SignalPoint[] =
        signal === "token_lockout"
          ? lockout.filter((s) => s.ecosystem === ecosystem)
          : input.release.filter((s) => s.ecosystem === ecosystem && s.signal === signal && s.isLatest);
      const availability =
        signal === "token_lockout" ? "observable" : getPlugin(ecosystem).signalMeta[signal].availability;
      // No launch date: the mechanism was always there (mandatory), so every release is eligible,
      // undated ones included.
      const since = launch.date ? Date.parse(`${launch.date}T00:00:00Z`) : null;
      const sinceLaunch =
        since === null ? rows : rows.filter((r) => r.publishedAt !== null && Date.parse(r.publishedAt) >= since);
      return [
        {
          ecosystem,
          mechanism,
          launch: launch.date,
          ...(launch.note ? { note: launch.note } : {}),
          all: tallyCounts(rows.map((r) => r.value), availability),
          eligible: tallyCounts(sinceLaunch.map((r) => r.value), availability),
          lowerBound: rows.some((r) => r.value === "unknown"),
        },
      ];
    }),
  );
}
