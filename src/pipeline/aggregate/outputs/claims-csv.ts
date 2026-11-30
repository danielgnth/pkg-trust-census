import type { SignalPoint } from "../../../types.ts";
import { defineCsv } from "../../shared/csv.ts";
import { layersByPackage, measuredSignals, type AggregateOutput } from "./context.ts";

/**
 * `claims.csv`: every kept release's signed claim (latest and quarter anchors) in ecosystems with
 * signing: its ladder level and the repository, commit, and workflow it names.
 */
export const claimsCsv: AggregateOutput = (ctx) => {
  const layers = layersByPackage(ctx.packages);
  return [
    defineCsv<SignalPoint>({
      file: "claims.csv",
      description: "One kept release's signed claim: ladder level, whether it was read, and the source it names.",
      format: "fixed4",
      columns: [
        ["ecosystem", (s) => s.ecosystem],
        ["package", (s) => s.package],
        ["layers", layers],
        ["version", (s) => s.version],
        ["published_at", (s) => s.publishedAt],
        ["is_latest", (s) => s.isLatest],
        ["quarter_anchors", (s) => s.quarterAnchors.join(",")],
        ["claim_level", (s) => s.details?.claimLevel ?? null],
        ["claim_read", (s) => s.details?.claimRead ?? null],
        ["repository", (s) => s.details?.repository ?? null],
        ["commit", (s) => s.details?.commit ?? null],
        ["workflow", (s) => s.details?.workflow ?? null],
      ],
    }).output(measuredSignals(ctx).filter((s) => s.signal === "source_named" && ctx.meta(s.ecosystem).hasSigning)),
  ];
};
