import { tallyCounts } from "../../../core/stats.ts";
import { activityWindowStart } from "../../../core/versions.ts";
import type { ActivityCell, Counts, EcosystemId, SignalPoint } from "../../../types.ts";
import type { LayerInput } from "../input.ts";

/** Observable `token_lockout` rows (the only package signal with a launch date in `eligible`). */
export const lockoutRows = (input: LayerInput): SignalPoint[] =>
  input.packageLevel.filter((s) => s.signal === "token_lockout" && s.availability === "observable");

/** Packages whose upload tokens are locked out in favour of trusted publishing, where observable. */
export function tokenLockout(input: LayerInput): Array<Counts & { ecosystem: EcosystemId }> {
  const rows = lockoutRows(input);
  return input.present.flatMap((ecosystem) => {
    const vals = rows.filter((s) => s.ecosystem === ecosystem).map((s) => s.value);
    return vals.length ? [{ ecosystem, ...tallyCounts(vals) }] : [];
  });
}

/** Packages with no release in the 36 months before the snapshot (`inactive_36m`). */
export function activity(input: LayerInput): ActivityCell[] {
  const since = activityWindowStart(input.asOf).toISOString();
  const rows = input.packageLevel.filter((s) => s.signal === "inactive_36m");
  return input.present.map((ecosystem) => ({
    ecosystem,
    since,
    ...tallyCounts(rows.filter((s) => s.ecosystem === ecosystem).map((s) => s.value)),
  }));
}
