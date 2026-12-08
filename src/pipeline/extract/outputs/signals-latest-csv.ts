import type { FieldTrace, SignalPoint } from "../../../types.ts";
import { defineCsv } from "../../shared/csv.ts";

const traces = (s: SignalPoint, pick: (t: FieldTrace) => unknown) => s.traces.map(pick).join(" | ");

/**
 * `signals_latest.csv`: the latest release's signals and every package-level signal, each with
 * its witnesses flattened (`|`-separated, one entry per `FieldTrace`).
 */
export const signalsLatestCsv = defineCsv<SignalPoint>({
  file: "signals_latest.csv",
  description: "One latest-release or package-level SignalPoint with the endpoint, cache key, status, SHA-256, field, and value of each trace.",
  format: "plain",
  columns: [
    ["ecosystem", (s) => s.ecosystem],
    ["package", (s) => s.package],
    ["version", (s) => s.version],
    ["scope", (s) => s.scope],
    ["published_at", (s) => s.publishedAt],
    ["signal", (s) => s.signal],
    ["value", (s) => s.value],
    ["availability", (s) => s.availability],
    ["rule_id", (s) => s.ruleId],
    ["endpoint_ids", (s) => traces(s, (t) => t.endpointId)],
    ["cache_keys", (s) => traces(s, (t) => t.cacheKey)],
    ["http_statuses", (s) => traces(s, (t) => t.httpStatus)],
    ["response_sha256s", (s) => traces(s, (t) => t.sha256)],
    ["fields", (s) => traces(s, (t) => t.field)],
    ["values", (s) => traces(s, (t) => JSON.stringify(t.value))],
  ],
});

export const isLatestOrPackage = (s: SignalPoint): boolean => s.isLatest || s.scope === "package";
