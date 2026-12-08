import type { SignalPoint } from "../../../types.ts";
import { defineCsv } from "../../shared/csv.ts";
import { layersByPackage, measuredSignals, type AggregateOutput } from "./context.ts";

/** `trust_downgrades.csv`: every package whose latest release has weaker evidence than an earlier one. */
export const trustDowngradesCsv: AggregateOutput = (ctx) => {
  const layers = layersByPackage(ctx.packages);
  return [
    defineCsv<SignalPoint>({
      file: "trust_downgrades.csv",
      description: "One downgraded package: its latest release and evidence, and the earlier release with stronger evidence.",
      format: "fixed4",
      columns: [
        ["ecosystem", (s) => s.ecosystem],
        ["package", (s) => s.package],
        ["layers", layers],
        ["latest_version", (s) => s.version],
        ["latest_publish_date", (s) => s.publishedAt],
        ["latest_evidence", (s) => s.details?.latestLevel ?? null],
        ["earlier_evidence", (s) => s.details?.priorLevel ?? null],
        ["earlier_version", (s) => s.details?.priorVersion ?? null],
      ],
    }).output(measuredSignals(ctx).filter((s) => s.signal === "trust_downgrade" && s.value === "true")),
  ];
};
