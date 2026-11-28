import type { EcosystemId, MatrixSignalId, ReportSignalId, SampleLayer, WithdrawalKind } from "../types.ts";
import type { MatrixCell } from "../stages/aggregate.ts";

export const SIGNAL_LABEL: Record<ReportSignalId, string> = {
  identity_publish: "Trusted publishing",
  artifact_signature: "Publisher signature",
  registry_integrity: "Registry integrity",
  build_provenance: "SLSA provenance",
  source_link: "Source link",
  transparency_log: "Transparency log",
  mfa_enforced: "MFA enforced",
  sigstore_attestation: "Sigstore attestation",
  pgp_signature: "PGP signature",
  signed_claim: "Signed",
  source_named: "Source named",
};

/** What each sample is, as a phrase: "adoption among …". */
export const LAYER_LABEL: Record<SampleLayer, string> = {
  top: "top packages",
  random: "random active packages",
};

/**
 * Matrix columns read from one mechanism, so they move together and are not independent
 * evidence (docs/methodology.md, Signals). Every table and chart that shows the matrix groups
 * them. On PyPI trusted publishing is inferred from the attestation that also makes the release
 * signed, so the two columns are one mechanism.
 */
export const SHARED_MECHANISM: ReadonlyArray<{ ecosystem: EcosystemId; signals: MatrixSignalId[]; mechanism: string }> = [
  {
    ecosystem: "pypi",
    signals: ["identity_publish", "signed_claim"],
    mechanism: "a PEP 740 attestation on any file of the release (trusted publishing is inferred from it)",
  },
];

export const ECOSYSTEM_LABEL: Record<EcosystemId, string> = {
  pypi: "PyPI",
  npm: "npm",
  crates: "crates.io",
  rubygems: "RubyGems",
  go: "Go",
  maven: "Maven Central",
  packagist: "Packagist",
};

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

/** "13 Oct 2026, 09:14 UTC" for an ISO instant; "13 Oct 2026" with `dateOnly`. Always UTC. */
export function humanDate(iso: string, dateOnly = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return dateOnly ? DAY.format(d) : `${DAY.format(d)}, ${TIME.format(d)} UTC`;
}

/** "Jul 2026" for a `YYYY-MM` month. */
export function humanMonth(ym: string): string {
  return /^\d{4}-\d{2}$/.test(ym) ? MONTH.format(new Date(`${ym}-01T00:00:00Z`)) : ym;
}

/**
 * The publishing-credential view: the trusted-publishing field read the other way round, not a
 * signal of its own. `true` is a trusted publisher, `false` an account credential, `unknown`
 * either. No response says whether an account credential was a token or a session, or whether it
 * expires, so the label names only what the registry accepts. Go and Packagist have no upload at
 * all: a release is a VCS tag, published by whoever controls the forge account.
 */
export const NO_UPLOAD: ReadonlySet<EcosystemId> = new Set(["go", "packagist"]);

export const PUBLISH_CREDENTIAL: Record<EcosystemId, string> = {
  npm: "account credential (which kind is not shown)",
  pypi: "account credential (API token); not distinguishable from trusted publishing without an attestation",
  crates: "account credential (API token)",
  rubygems: "account credential (user API key)",
  maven: "account credential (Portal user token); no trusted publishing exists",
  go: "not applicable: the forge account publishes (VCS tags)",
  packagist: "not applicable: the forge account publishes (VCS tags)",
};

/** Why a registry has no withdrawal counts, for registries that expose none. */
export const WITHDRAWAL_BLIND: Partial<Record<EcosystemId, string>> = {
  rubygems: "yanked versions vanish from every API, so yanks cannot be counted",
  maven: "nothing can be withdrawn",
  packagist: "soft-deleted versions are not in the public API",
};

export const WITHDRAWAL_LABEL: Record<WithdrawalKind, string> = {
  yanked: "yanked",
  unpublished: "unpublished",
  deprecated: "deprecated (still installs)",
  retracted: "retracted (all time)",
};

export function pctText(p: number | null): string {
  return p == null ? "–" : `${Math.round(p * 100)}%`;
}

/** Like `pctText`, but a small non-zero share reads "<1%" instead of rounding to 0%. */
export function pctSmall(p: number): string {
  return p > 0 && p < 0.005 ? "<1%" : pctText(p);
}

/**
 * One matrix cell as text. Cells the registry cannot report on never show a percentage,
 * so "no mechanism" and "not exposed" stay visibly different from "0%".
 * An inferred signal with unknowns is a lower bound, marked "≥".
 */
export function cellText(c: MatrixCell): string {
  if (c.signal === "identity_publish" && NO_UPLOAD.has(c.ecosystem)) return "n/a — the forge account publishes";
  if (c.availability === "no_mechanism") return "— no mechanism";
  if (c.availability === "not_exposed") return "n/a — not exposed";
  if (c.n === 0) return "no data";
  const bound = c.availability === "inferred" && c.u > 0 ? "≥ " : "";
  const mandatory = c.mandatory ? " · mandatory" : "";
  return `${bound}${pctText(c.pct)} (${c.t}/${c.n}) ${intervalText(c.lo, c.hi)}${mandatory}`;
}

/** A 95% interval as "[8–12%]"; the "≥" of an inferred share stays outside it, since an interval cannot repair a lower bound. */
export function intervalText(lo: number | null, hi: number | null): string {
  if (lo == null || hi == null) return "";
  return `[${Math.round(lo * 100)}–${Math.round(hi * 100)}%]`;
}
