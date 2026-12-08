import { getPlugin } from "../../../adapters/index.ts";
import { tallyCounts } from "../../../core/stats.ts";
import { RELEASE_SIGNALS, type MatrixCell, type SeriesPoint, type SignalPoint } from "../../../types.ts";
import { bySignal, type LayerInput } from "../input.ts";

const values = (rows: readonly SignalPoint[]) => rows.map((r) => r.value);

/** Latest-release adoption per ecosystem × release signal, with the plug-in's availability. */
export function matrix(input: LayerInput): MatrixCell[] {
  const rows = bySignal(input.release.filter((s) => s.isLatest));
  return input.present.flatMap((ecosystem) =>
    RELEASE_SIGNALS.map((signal) => {
      const meta = getPlugin(ecosystem).signalMeta[signal];
      return {
        ecosystem,
        signal,
        availability: meta.availability,
        mandatory: meta.mandatory,
        ...tallyCounts(values(rows(ecosystem, signal)), meta.availability),
      };
    }),
  );
}

/** The same cells over the quarterly anchor releases; quarters with no anchor are left out. */
export function series(input: LayerInput): SeriesPoint[] {
  const rows = bySignal(input.release);
  return input.quarters.flatMap((quarter) =>
    input.present.flatMap((ecosystem) =>
      RELEASE_SIGNALS.flatMap((signal) => {
        const anchored = rows(ecosystem, signal).filter((s) => s.quarterAnchors.includes(quarter));
        if (anchored.length === 0) return [];
        const { availability } = getPlugin(ecosystem).signalMeta[signal];
        return [{ quarter, ecosystem, signal, ...tallyCounts(values(anchored), availability) }];
      }),
    ),
  );
}
