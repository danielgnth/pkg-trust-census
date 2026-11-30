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

/**
 * The response field each rule reads its value from: `traces[index]` must cite this endpoint and
 * a field matching `field`. Without it a rule that only asks "is the traced value non-null" would
 * accept a trace pointed at any non-null field of the right response.
 */
const RULE_WITNESS: Record<string, { index: number; endpointId: string; field: RegExp }> = {
  "pypi.trusted_publishing.from_pep740": { index: 0, endpointId: "pypi.simple_index", field: /^files\[\d+\]\.provenance$/ },
  "pypi.signed.pep740": { index: 0, endpointId: "pypi.simple_index", field: /^files\[\d+\]\.provenance$/ },
  "pypi.source_named.fulcio_cert": { index: 0, endpointId: "pypi.simple_index", field: /^files\[\d+\]\.provenance$/ },
  "pypi.trusted_publishing.no_matched_files": { index: 0, endpointId: "pypi.simple_index", field: /^versions$/ },
  "pypi.signed.no_matched_files": { index: 0, endpointId: "pypi.simple_index", field: /^versions$/ },
  "pypi.source_named.no_matched_files": { index: 0, endpointId: "pypi.simple_index", field: /^versions$/ },
  "npm.trusted_publishing": { index: 0, endpointId: "npm.packument", field: /^versions\[".*"\]\._npmUser\.trustedPublisher$/ },
  "npm.signed": { index: 0, endpointId: "npm.packument", field: /^versions\[".*"\]\.dist\.attestations$/ },
  "npm.registry_integrity": { index: 0, endpointId: "npm.packument", field: /^versions\[".*"\]\.dist\.signatures\[\d+\]$/ },
  "crates.trusted_publishing": { index: 0, endpointId: "crates.versions_page", field: /^versions\[\d+\]\.trustpub_data$/ },
  "crates.token_lockout": { index: 0, endpointId: "crates.crate_info", field: /^crate\.trustpub_only$/ },
  "rubygems.trusted_publishing.version_page": { index: 0, endpointId: "rubygems.version_page", field: /^pushedBy$/ },
  "rubygems.trusted_publishing.version_page_user": { index: 0, endpointId: "rubygems.version_page", field: /^pushedBy$/ },
  "rubygems.trusted_publishing.from_attestation": { index: 1, endpointId: "rubygems.attestations", field: /^\[\d+\]$/ },
  "rubygems.trusted_publishing.pre_tracking_unknown": { index: 1, endpointId: "rubygems.attestations", field: /^\[\d+\]$/ },
  "rubygems.signed.sigstore_only": { index: 0, endpointId: "rubygems.attestations", field: /^\[\d+\]$/ },
  "rubygems.source_named.fulcio_cert": { index: 0, endpointId: "rubygems.attestations", field: /^\[\d+\]$/ },
  "rubygems.rubygems_mfa_required": { index: 0, endpointId: "rubygems.versions", field: /^\[\d+\]\.metadata\.rubygems_mfa_required$/ },
  "go.registry_integrity": { index: 0, endpointId: "go.sumdb_lookup", field: /^\$httpStatus$/ },
};

/** Why the signal's traces cannot be the witness its rule reads, or null when they can. */
export function ruleWitnessError(s: SignalPoint): string | null {
  const want = RULE_WITNESS[s.ruleId];
  if (!want) return null;
  const t = s.traces[want.index];
  if (!t) return `rule ${s.ruleId} needs trace ${want.index}, found ${s.traces.length} traces`;
  if (t.endpointId !== want.endpointId || !want.field.test(t.field)) {
    return `rule ${s.ruleId} reads ${want.endpointId} ${want.field.source}, trace ${want.index} cites ${t.endpointId} '${t.field}'`;
  }
  return null;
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
      // The release is listed, but no file of it was matched.
      return Array.isArray(s.traces[0]?.value) && s.traces[0].value.includes(s.version) ? "unknown" : "false";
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
    case "rubygems.trusted_publishing.pre_tracking_unknown": {
      // Neither a "Pushed by" record (trusted publisher or user) nor an attestation.
      const kind = (s.traces[0]?.value as { kind?: string } | null)?.kind;
      if (kind === "trusted_publisher" || s.traces[1]?.value != null) return "true";
      return kind === "user" ? "false" : "unknown";
    }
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
