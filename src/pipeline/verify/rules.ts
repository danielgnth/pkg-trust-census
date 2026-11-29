/**
 * Independent re-derivation of every `SignalPoint.value` from its traces, by `ruleId`. This
 * deliberately restates each adapter rule (`src/adapters/<eco>/signals.ts`) without importing it:
 * a rule changed in one place and not the other fails verification. A new rule needs a case here.
 */

import { TRUST_LEVELS, type FieldTrace, type SignalPoint, type SignalValue } from "../../types.ts";

/** Exclusive end of quarter `2024Q1` (= start of the next quarter), UTC. */
export function quarterCloseMs(label: string): number | null {
  const m = /^(\d{4})Q([1-4])$/.exec(label);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) * 3, 1);
}

function traceSubValue(traces: readonly FieldTrace[], suffix: string): unknown {
  return traces.find((t) => t.field.endsWith(suffix))?.value ?? null;
}

/** The value the signal's rule gives for its traces, or null for an unknown rule. */
export function recomputeSignalValue(s: SignalPoint, windowStartMs: number): SignalValue | null {
  if (s.availability === "no_mechanism" || s.availability === "not_applicable") return "false";
  if (s.availability === "not_exposed") return "unknown";

  if (s.signal === "inactive_36m") {
    const raw = s.traces[0]?.value;
    if (typeof raw !== "string" || raw.startsWith("0001-01-01T00:00:00")) return "unknown";
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) return "unknown";
    return ms < windowStartMs ? "true" : "false";
  }

  if (s.signal === "trust_downgrade") {
    const latest = s.details?.latestLevel;
    const prior = s.details?.priorLevel;
    if (!latest || !prior) return null;
    return TRUST_LEVELS.indexOf(prior) > TRUST_LEVELS.indexOf(latest) ? "true" : "false";
  }

  switch (s.ruleId) {
    case "pypi.trusted_publishing.no_matched_files":
    case "pypi.signed.no_matched_files":
    case "pypi.source_named.no_matched_files":
      return "unknown";
    case "pypi.trusted_publishing.from_pep740":
      return typeof s.traces[0]?.value === "string" && s.traces[0].value.length > 0
        ? "true"
        : "unknown";
    case "pypi.signed.pep740":
      return typeof s.traces[0]?.value === "string" && s.traces[0].value.length > 0
        ? "true"
        : "false";
    case "pypi.source_named.fulcio_cert": {
      if (typeof s.traces[0]?.value !== "string" || !s.traces[0].value) return "false";
      const repo = traceSubValue(s.traces, "#fulcio.repository");
      const commit = traceSubValue(s.traces, "#fulcio.commit");
      return Boolean(repo && commit) ? "true" : "false";
    }
    case "npm.trusted_publishing":
    case "npm.signed":
    case "npm.registry_integrity":
    case "crates.trusted_publishing":
      return s.traces[0]?.value != null ? "true" : "false";
    case "npm.source_named": {
      const repo = traceSubValue(s.traces, "#slsa.repository");
      const commit = traceSubValue(s.traces, "#slsa.commit");
      return Boolean(repo && commit) ? "true" : "false";
    }
    case "crates.token_lockout":
      return typeof s.traces[0]?.value === "boolean"
        ? (String(s.traces[0].value) as "true" | "false")
        : "unknown";
    case "rubygems.trusted_publishing.version_page":
      return (s.traces[0]?.value as { kind?: string } | null)?.kind === "trusted_publisher"
        ? "true"
        : "false";
    case "rubygems.trusted_publishing.from_attestation":
      return s.traces[1]?.value != null ? "true" : "unknown";
    case "rubygems.trusted_publishing.version_page_user":
      return (s.traces[0]?.value as { kind?: string } | null)?.kind === "user" ? "false" : "unknown";
    case "rubygems.trusted_publishing.pre_tracking_unknown":
      return "unknown";
    case "rubygems.signed.sigstore_only":
      return s.traces[0]?.value != null ? "true" : "unknown";
    case "rubygems.source_named.fulcio_cert": {
      if (s.traces[0]?.value == null) return "unknown";
      const repo = traceSubValue(s.traces, "#fulcio.repository");
      const commit = traceSubValue(s.traces, "#fulcio.commit");
      return Boolean(repo && commit) ? "true" : "false";
    }
    case "rubygems.rubygems_mfa_required":
      return s.traces[0]?.value === "true" ? "true" : "false";
    case "go.registry_integrity":
      return s.traces[0]?.httpStatus === 200 ? "true" : "false";
    case "maven.signed":
      return s.traces.some((t) => t.field === "$httpStatus" && t.httpStatus === 200)
        ? "true"
        : "false";
    case "maven.source_named": {
      const repo = traceSubValue(s.traces, "#fulcio.repository");
      const commit = traceSubValue(s.traces, "#fulcio.commit");
      return Boolean(repo && commit) ? "true" : "false";
    }
    default:
      return null;
  }
}
