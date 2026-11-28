/**
 * Signals derived from the stored ones at aggregate time (docs/methodology.md, Signals). Nothing here
 * is stored: `version_signals` keeps what each adapter read, and the aggregate turns it into one
 * signal per mechanism.
 *
 * - `sigstore_attestation`: the release carries a Sigstore attestation, whatever its predicate. The
 *   stored publisher signature, SLSA provenance and transparency log read that one bundle up to three
 *   times; this counts it once.
 * - `pgp_signature`: the release carries a PGP signature (Maven Central). The stored publisher
 *   signature folds it together with the optional Sigstore bundle; this keeps it apart.
 */

import { CLAIM_SIGNALS, type Availability, type ClaimSignalId, type DerivedSignalId, type EcosystemId, type ReportSignalId, type SignalId, type SignalValue } from "../types.ts";
import { availabilityOf, type AvailabilityFact } from "../facts/index.ts";

/** What one stored signal of one release says. */
export interface StoredValue {
  value: SignalValue;
  evidence: string | null;
}

interface Rule {
  availability: Availability;
  mandatory?: boolean;
  /** The stored signals the value is read from. */
  from: SignalId[];
  detectionMethod: string;
  notes?: string;
  derive(stored: Partial<Record<SignalId, StoredValue>>): SignalValue;
}

const NO_MECHANISM = (why: string): Rule => ({ availability: "no_mechanism", from: [], detectionMethod: "none", notes: why, derive: () => "false" });

/** `true` when any is true, `false` when all are false, else `unknown`. */
function any(values: Array<SignalValue | undefined>): SignalValue {
  if (values.includes("true")) return "true";
  return values.length > 0 && values.every((v) => v === "false") ? "false" : "unknown";
}

const RULES: Record<DerivedSignalId, Record<EcosystemId, Rule>> = {
  sigstore_attestation: {
    npm: { availability: "observable", from: ["transparency_log"], detectionMethod: "versions[v].dist.attestations present (stored as transparency_log)", notes: "npm accepts attestations only with an SLSA predicate.", derive: (s) => s.transparency_log?.value ?? "unknown" },
    pypi: { availability: "observable", from: ["artifact_signature"], detectionMethod: "PEP 740 provenance on any file of the release (stored as artifact_signature)", derive: (s) => s.artifact_signature?.value ?? "unknown" },
    rubygems: { availability: "observable", from: ["transparency_log"], detectionMethod: "/api/v1/attestations/{g}-{v}.json non-empty (stored as transparency_log)", notes: "An empty list is a real negative for Sigstore; legacy gem-cert signatures are another mechanism, not exposed.", derive: (s) => s.transparency_log?.value ?? "unknown" },
    maven: { availability: "observable", from: ["transparency_log", "build_provenance"], detectionMethod: ".pom.sigstore.json or .jar.build.slsa present (stored as transparency_log, build_provenance)", notes: "Optional; validated by the Central Portal since 2025-01-28.", derive: (s) => any([s.transparency_log?.value, s.build_provenance?.value]) },
    crates: NO_MECHANISM("crates.io has no attestation scheme."),
    go: NO_MECHANISM("Module authors cannot sign modules."),
    packagist: NO_MECHANISM("Packagist has no signing mechanism."),
  },
  pgp_signature: {
    maven: {
      availability: "observable",
      mandatory: true,
      from: ["artifact_signature"],
      detectionMethod: "HEAD {artifact}-{v}.pom.asc returns 200 (the stored artifact_signature's evidence is the .asc URL)",
      notes: "PGP signatures required for every file since the early 2010s (not retroactive).",
      derive: (s) => {
        const sig = s.artifact_signature;
        if (!sig || sig.value === "unknown") return "unknown";
        // The stored signal is `.asc` ?? `.sigstore.json`: true with a bundle URL means no PGP signature.
        return sig.value === "true" && sig.evidence?.endsWith(".asc") ? "true" : "false";
      },
    },
    pypi: NO_MECHANISM("PyPI removed PGP signature support in 2023."),
    npm: NO_MECHANISM("npm accepts no publisher PGP signatures."),
    crates: NO_MECHANISM("crates.io has no artifact signing scheme."),
    rubygems: NO_MECHANISM("RubyGems' legacy gem signing is X.509, not PGP, and is not exposed by the API."),
    go: NO_MECHANISM("Module authors cannot sign modules."),
    packagist: NO_MECHANISM("Packagist has no signing mechanism."),
  },
};

export const isDerived = (signal: ReportSignalId): signal is DerivedSignalId => signal in RULES;
export const isClaimSignal = (signal: ReportSignalId): signal is ClaimSignalId => (CLAIM_SIGNALS as readonly string[]).includes(signal);

/** How each ecosystem's claim level is read, for the claim signals' availability rows. */
const CLAIM_RULES: Record<EcosystemId, { availability: Availability; mandatory?: boolean; detectionMethod: string; notes?: string }> = {
  npm: { availability: "observable", detectionMethod: "dist.attestations present ⇒ signed; its SLSA statement (registry.npmjs.org/-/npm/v1/attestations/{p}@{v}) names repository and commit ⇒ source named" },
  pypi: { availability: "observable", detectionMethod: "PEP 740 provenance on any file ⇒ signed; the attestation's Fulcio certificate names repository and commit ⇒ source named", notes: "Google Cloud publishers' certificates name no repository." },
  rubygems: { availability: "inferred", detectionMethod: "/api/v1/attestations/{g}-{v}.json non-empty ⇒ signed; a bundle's Fulcio certificate names repository and commit ⇒ source named; empty ⇒ unknown", notes: "Legacy gem-cert signatures are not exposed, so a release without an attestation is unknown, not unsigned." },
  maven: { availability: "observable", mandatory: true, detectionMethod: ".asc (PGP, present, not verified), .sigstore.json or .jar.build.slsa ⇒ signed; the .sigstore.json certificate names repository and commit ⇒ source named", notes: "Each bundle is placed by what its own certificate names; PGP signatures name no source." },
  crates: { availability: "no_mechanism", detectionMethod: "none", notes: "crates.io has no signing scheme; trusted publishing is an unsigned registry record." },
  go: { availability: "no_mechanism", detectionMethod: "none", notes: "Module authors cannot sign modules." },
  packagist: { availability: "no_mechanism", detectionMethod: "none", notes: "Packagist has no signing mechanism." },
};

/** The derived signal's value for one release, from its stored signals. */
export function deriveValue(signal: DerivedSignalId, ecosystem: EcosystemId, stored: Partial<Record<SignalId, StoredValue>>): SignalValue {
  return RULES[signal][ecosystem].derive(stored);
}

/** The availability class of any reported signal, stored or derived, in the shape of the stored facts. */
export function reportAvailability(ecosystem: EcosystemId, signal: ReportSignalId): Omit<AvailabilityFact, "signalId"> & { signalId: ReportSignalId; from: SignalId[] } {
  if (isClaimSignal(signal)) {
    const r = CLAIM_RULES[ecosystem];
    // Source named is optional everywhere, so only "signed" carries Maven's PGP mandate.
    return { ecosystem, signalId: signal, availability: r.availability, mandatory: signal === "signed_claim" && (r.mandatory ?? false), detectionMethod: r.detectionMethod, notes: r.notes ?? null, from: r.availability === "no_mechanism" ? [] : ["artifact_signature", "transparency_log"] };
  }
  if (!isDerived(signal)) return { ...availabilityOf(ecosystem, signal), from: [signal] };
  const r = RULES[signal][ecosystem];
  return { ecosystem, signalId: signal, availability: r.availability, mandatory: r.mandatory ?? false, detectionMethod: r.detectionMethod, notes: r.notes ?? null, from: r.from };
}

/**
 * Signed claim strength, one ladder per release (docs/methodology.md, Signed claim strength):
 *
 * - `none`: no signature of any kind;
 * - `signed`: a signature exists, but its signed content names no source: Maven's PGP `.asc`
 *   (present, not verified), a Sigstore certificate naming no repository (PyPI's Google Cloud
 *   publishers), a Maven bundle whose certificate names no source;
 * - `source_named`: the Sigstore certificate or the SLSA statement (npm) names repository and commit;
 * - `unknown`: the registry's data does not settle it (RubyGems without an attestation: legacy
 *   `gem cert` signatures are not exposed; a PyPI release with no matched files).
 *
 * Null where the ecosystem has no signing mechanism (crates.io, Go, Packagist).
 */
export const CLAIM_LEVELS = ["none", "signed", "source_named", "unknown"] as const;
export type ClaimLevel = (typeof CLAIM_LEVELS)[number];

/** A release's stored claim columns (`package_versions.claim_*`). */
export interface StoredClaim {
  /** Null: no Sigstore or SLSA claim; false: one exists but was unreadable. */
  read: boolean | null;
  repository: string | null;
  commit: string | null;
  workflow: string | null;
}

const NO_SIGNING: ReadonlySet<EcosystemId> = new Set(["crates", "go", "packagist"]);

export function claimLevel(ecosystem: EcosystemId, stored: Partial<Record<SignalId, StoredValue>>, claim: StoredClaim): ClaimLevel | null {
  if (NO_SIGNING.has(ecosystem)) return null;
  // A readable claim decides; an unreadable one still proves a signature.
  const bySigstore = (attested: SignalValue | undefined): ClaimLevel | undefined =>
    attested === "true" ? (claim.read && claim.repository && claim.commit ? "source_named" : "signed") : undefined;
  switch (ecosystem) {
    case "npm":
      return bySigstore(stored.transparency_log?.value) ?? (stored.transparency_log?.value === "false" ? "none" : "unknown");
    case "pypi":
      return bySigstore(stored.artifact_signature?.value) ?? (stored.artifact_signature?.value === "false" ? "none" : "unknown");
    case "rubygems":
      // An empty attestation list rules out Sigstore only; a legacy gem-cert signature is not exposed.
      return bySigstore(stored.transparency_log?.value) ?? "unknown";
    case "maven": {
      const bundle = bySigstore(stored.transparency_log?.value);
      if (bundle === "source_named") return bundle;
      if (bundle || deriveValue("pgp_signature", "maven", stored) === "true" || stored.build_provenance?.value === "true") return "signed";
      return stored.artifact_signature?.value === "false" ? "none" : "unknown";
    }
    default:
      return null;
  }
}
