/**
 * The paper's measurement dimensions on one page (`paper.md`) and as plain CSVs for pgfplots
 * (`paper/*.csv`), top and random side by side (docs/methodology.md, Census dimensions):
 *
 * 1. trusted publishing per release, and the publishing credential as the same field read back;
 * 2. signed claim strength: none < signed < source named, with what the claims name;
 * 3. trust downgrade on the combined ladder;
 * 4. eligible-release denominators;
 * 5. activity context;
 * 6. the quarterly series of 1 and 2;
 * 7–10. token lockout, MFA (RubyGems' per-gem flag as footnote data), registry integrity and the
 *    threat coverage matrix are curated tables, linked from here.
 *
 * The CSVs carry numbers only, comma-separated, one header row, `nan` for a missing value, so
 * `\pgfplotstableread[col sep=comma]` reads them as they are.
 */

import { ECOSYSTEMS, MATRIX_SIGNALS, type EcosystemId, type ReportSignalId, type SampleLayer } from "../types.ts";
import type { ActivityCell, Aggregate, ClaimTally, Counts, EligibleCell, TrustDowngradeCell } from "../stages/aggregate.ts";
import { ECOSYSTEM_LABEL, NO_UPLOAD, SIGNAL_LABEL, intervalText, pctText } from "./labels.ts";
import { LAUNCH_LABEL, launchOf } from "../facts/launches.ts";
import { TRUST_HISTORY, type TrustLevel } from "../extract/trust.ts";
import { COVERAGE, THREATS, cellLevel, cellUncertain, coverageOf, shortLevel } from "../facts/coverage.ts";
import { reportAvailability } from "../stages/derived.ts";
import { outDir } from "../stages/aggregate.ts";
import { relative } from "node:path";

type Csv = (header: string[], rows: unknown[][]) => string;

const LAYERS: SampleLayer[] = ["top", "random"];

export const TRUST_LEVEL_LABEL: Record<TrustLevel, string> = {
  none: "none",
  signed: "signed",
  source_named: "source named",
  trusted_publisher: "trusted publisher (unsigned)",
  trusted_publisher_source: "trusted publisher + source named",
  staged_publish: "staged publish",
};

/** "34% [30–38%] (170/500)", with "≥" for a lower bound; "–" without data. */
function share(c: Counts | undefined, lowerBound = false): string {
  if (!c || c.n === 0) return "–";
  return `${lowerBound && c.u > 0 ? "≥ " : ""}${pctText(c.pct)} ${intervalText(c.lo, c.hi)} (${c.t}/${c.n})`;
}

const present = (agg: Aggregate) => ECOSYSTEMS.filter((e) => agg.coverage.some((c) => c.ecosystem === e));

/** Trusted publishing as the census reports it: a share, n/a where the forge account publishes, or no mechanism. */
function tpText(agg: Aggregate, e: EcosystemId): string {
  if (NO_UPLOAD.has(e)) return "n/a (forge account publishes)";
  const c = agg.matrix.find((m) => m.ecosystem === e && m.signal === "identity_publish");
  if (!c || c.availability === "no_mechanism") return "no mechanism";
  return share(c, c.availability === "inferred");
}

function claimText(agg: Aggregate, e: EcosystemId, signal: "signed_claim" | "source_named"): string {
  const c = agg.matrix.find((m) => m.ecosystem === e && m.signal === signal);
  if (!c || c.availability === "no_mechanism") return "no mechanism";
  return share(c, c.availability === "inferred");
}

function downgradeText(d: TrustDowngradeCell | undefined): string {
  if (!d) return "–";
  return `${d.scope === "stored releases" ? "≥ " : ""}${share(d)}`;
}

function eligibleText(c: EligibleCell | undefined, which: "all" | "eligible"): string {
  if (!c) return "–";
  return share(c[which], c.lowerBound);
}

export function paperMarkdown(top: Aggregate, random: Aggregate | null): string {
  const aggs = [top, random].filter((a): a is Aggregate => a != null);
  const ecosystems = present(top);
  const both = (f: (a: Aggregate) => string) => aggs.map(f).join(" | ");
  const head = (label: string) => aggs.map((a) => `${label} (${a.layer})`).join(" | ");
  const rule = (k: number) => `|---|${Array(k).fill("---").join("|")}|`;

  const lines: string[] = [
    `# Paper dimensions — snapshot ${top.snapshotId}`,
    "",
    "Every number the paper's census and survey sections use, top and random sample side by side, latest release unless",
    "stated. Brackets: 95% Wilson interval. `≥`: a lower bound (unknowns count as not adopted). The pgfplots tables are in",
    `[\`paper/\`](paper/). Method: [methodology](${relative(outDir(top.snapshotId), "docs/methodology.md")}#census-dimensions).`,
    "",
    "## 1–2. Trusted publishing and signed claim strength",
    "",
    `| Platform | ${head("Trusted publishing")} | ${head("Signed")} | ${head("Source named")} |`,
    rule(aggs.length * 3),
    ...ecosystems.map((e) => `| **${ECOSYSTEM_LABEL[e]}** | ${both((a) => tpText(a, e))} | ${both((a) => claimText(a, e, "signed_claim"))} | ${both((a) => claimText(a, e, "source_named"))} |`),
    "",
    "*Signed* counts signed and source named together. PyPI and RubyGems show trusted publishing only through an attestation",
    "(RubyGems also on the version page), so an upload without one is unknown and the cell is a lower bound. Maven Central has",
    "no trusted publishing; on Go and Packagist the forge account publishes. RubyGems without an attestation is unknown for",
    "*signed*: legacy gem-cert signatures are not exposed. Maven's *signed* is the PGP `.asc` (present, not verified).",
    "",
    "### Claim ladder, latest release",
    "",
    `| Platform | ${aggs.map((a) => `none · signed · source named · unknown (${a.layer})`).join(" | ")} |`,
    rule(aggs.length),
    ...top.claims.map((c) => `| **${ECOSYSTEM_LABEL[c.ecosystem]}** | ${aggs.map((a) => ladderText(a.claims.find((x) => x.ecosystem === c.ecosystem))).join(" | ")} |`),
    "",
    "### What the signed claims name",
    "",
    "Readable Sigstore certificates and npm SLSA statements, with repository, commit and workflow counted apart. If a claim",
    "named a repository but no commit, or a commit but no workflow, two levels (signed, source named) would not be enough.",
    "",
    "| Platform | Sample | Releases | Claims | Unread | Repo + commit | Repo, no commit | Commit, no repo | Neither | Commit, no workflow | Signed, no source (any signature) |",
    "|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...aggs.flatMap((a) =>
      a.claimSplit.map((s) => `| ${ECOSYSTEM_LABEL[s.ecosystem]} | ${a.layer} | ${s.scope === "latest" ? "latest" : "latest + anchors"} | ${s.claims} | ${s.unread} | ${s.repositoryAndCommit} | ${s.repositoryNoCommit} | ${s.commitNoRepository} | ${s.noSource} | ${s.commitNoWorkflow} | ${s.signedNoSource} |`),
    ),
    "",
    "*Signed, no source* is every release at the signed level: claims that name neither repository nor commit, and Maven's",
    "PGP-only releases.",
    "",
    "## 3. Trust downgrade",
    "",
    "Latest release below the strongest level of a release published before it (by date; pre-releases left out of a stable",
    "release's history), on the ladder none < signed < source named < trusted publisher with source named < staged publish",
    "(npm, as pnpm's `trustPolicy: no-downgrade`). crates.io's trusted publishing is an unsigned registry record, its own",
    "level above none.",
    "",
    `| Platform | History | ${head("Downgrades")} | ${aggs.map((a) => `Had earlier evidence (${a.layer})`).join(" | ")} | ${aggs.map((a) => `Transitions (${a.layer})`).join(" | ")} |`,
    rule(1 + aggs.length * 3),
    ...ECOSYSTEMS.filter((e) => ecosystems.includes(e)).map((e) => {
      const h = TRUST_HISTORY[e];
      if (h.scope == null) return `| **${ECOSYSTEM_LABEL[e]}** | left out: ${h.why} | ${aggs.map(() => "–").join(" | ")} | ${aggs.map(() => "–").join(" | ")} | ${aggs.map(() => "–").join(" | ")} |`;
      const ds = aggs.map((a) => a.trustDowngrades.find((d) => d.ecosystem === e));
      const transitions = (d: TrustDowngradeCell | undefined) =>
        d && Object.keys(d.transitions).length ? Object.entries(d.transitions).map(([k, n]) => `${k.replace(/[a-z_]+/g, (l) => TRUST_LEVEL_LABEL[l as TrustLevel] ?? l)}: ${n}`).join("; ") : "–";
      return `| **${ECOSYSTEM_LABEL[e]}** | ${h.scope} | ${ds.map(downgradeText).join(" | ")} | ${ds.map((d) => d?.withPriorEvidence ?? "–").join(" | ")} | ${ds.map(transitions).join(" | ")} |`;
    }),
    "",
    "On PyPI and RubyGems a downgrade means the latest release lost the attestation an earlier one had; it may still have been",
    "published through trusted publishing. Maven's history is the latest release against its stored quarter anchors only, so",
    "its share is a lower bound (`≥`).",
    "",
    "## 4. Eligible releases",
    "",
    "Each per-package mechanism over all sampled packages and over those whose latest release was published on or after the",
    "mechanism's launch in that ecosystem.",
    "",
    `| Platform | Mechanism | Launch | ${head("All")} | ${head("Eligible")} |`,
    rule(2 + aggs.length * 2),
    ...top.eligible.map((c) => {
      const cs = aggs.map((a) => a.eligible.find((x) => x.ecosystem === c.ecosystem && x.mechanism === c.mechanism));
      const l = launchOf(c.ecosystem, c.mechanism);
      return `| **${ECOSYSTEM_LABEL[c.ecosystem]}** | ${LAUNCH_LABEL[c.mechanism]} | ${c.launch ?? "always (mandatory)"}${l?.note ? ` — ${l.note}` : ""} | ${cs.map((x) => eligibleText(x, "all")).join(" | ")} | ${cs.map((x) => eligibleText(x, "eligible")).join(" | ")} |`;
    }),
    "",
    "## 5. Activity",
    "",
    "Packages whose newest stored release (the latest, or a quarter anchor) is older than 36 months before the snapshot.",
    "The random sample is active by construction (a release in the 36 months), so its share is near 0 by definition.",
    "",
    `| Platform | ${head("No release in 36 months")} |`,
    rule(aggs.length),
    ...ecosystems.map((e) => `| **${ECOSYSTEM_LABEL[e]}** | ${aggs.map((a) => activityText(a.activity.find((x) => x.ecosystem === e))).join(" | ")} |`),
    "",
    "## 6. Adoption over time",
    "",
    "Per quarter from 2024Q1: the newest stable release published by the quarter's end that the registry still lists today",
    "(yanked releases excluded; binary search over the version list for Go and Maven). Series: `timeseries.csv`,",
    "`paper/adoption_over_time_<signal>_<sample>.csv`; chart `charts/adoption.svg`.",
    "",
    `| Platform | Signal | ${aggs.map((a) => `${a.quarters[0]} → latest (${a.layer})`).join(" | ")} |`,
    rule(1 + aggs.length),
    ...MATRIX_SIGNALS.flatMap((s) =>
      ecosystems
        .filter((e) => reportAvailability(e, s).availability !== "no_mechanism" && !(s === "identity_publish" && NO_UPLOAD.has(e)))
        .map((e) => `| **${ECOSYSTEM_LABEL[e]}** | ${SIGNAL_LABEL[s]} | ${aggs.map((a) => trendText(a, e, s)).join(" | ")} |`),
    ),
    "",
    "## 7–9. Token lockout, MFA, registry integrity",
    "",
    `| Platform | ${aggs.map((a) => `crates.io \`trustpub_only\` (${a.layer})`).join(" | ")} | ${aggs.map((a) => `RubyGems \`rubygems_mfa_required\` (${a.layer})`).join(" | ")} |`,
    rule(aggs.length * 2),
    `| | ${aggs.map((a) => share(a.tokenLockout.find((x) => x.ecosystem === "crates"))).join(" | ")} | ${aggs.map((a) => share(a.matrix.find((m) => m.ecosystem === "rubygems" && m.signal === "mfa_enforced"))).join(" | ")} |`,
    "",
    "Token lockout per registry and MFA policy: the governance table ([policies.md](policies.md), rows *Token lockout* and *MFA",
    "required*). crates.io's `trustpub_only` is the crate's current setting, not per release. RubyGems' per-gem MFA flag is",
    "footnote data, not an adoption column. Registry integrity (npm registry signatures, Go's checksum database) is entry point",
    "(F) of the coverage matrix.",
    "",
    "## 10. Threat coverage",
    "",
    `| Platform | ${THREATS.map((t) => t.id).join(" | ")} |`,
    rule(THREATS.length),
    ...ecosystems.map((e) => `| **${ECOSYSTEM_LABEL[e]}** | ${THREATS.map((t) => coverageCode(e, t.id)).join(" | ")} |`),
    "",
    "M maintainer, C consumer, R registry. `?` uncertain (the source does not settle it); `†` unsourced (no curated source at",
    "all). Mechanisms and sources: [coverage.md](coverage.md).",
    "",
  ];
  return lines.join("\n");
}

function ladderText(c: ClaimTally | undefined): string {
  if (!c) return "–";
  const n = c.none + c.signed + c.sourceNamed + c.unknown;
  const p = (k: number) => (n ? `${Math.round((k / n) * 100)}%` : "–");
  return `${p(c.none)} · ${p(c.signed)} · ${p(c.sourceNamed)} · ${p(c.unknown)} (n=${n})`;
}

function activityText(c: ActivityCell | undefined): string {
  if (!c || c.n === 0) return "–";
  return `${share(c)}${c.u ? `, ${c.u} undated` : ""}`;
}

function trendText(agg: Aggregate, e: EcosystemId, s: ReportSignalId): string {
  const first = agg.series.find((p) => p.quarter === agg.quarters[0] && p.ecosystem === e && p.signal === s);
  const latest = agg.matrix.find((m) => m.ecosystem === e && m.signal === s);
  const bound = latest?.availability === "inferred" ? "≥ " : "";
  return `${first ? `${bound}${pctText(first.pct)} (n=${first.n})` : "–"} → ${latest ? `${bound}${pctText(latest.pct)} (n=${latest.n})` : "–"}`;
}

function coverageCode(e: EcosystemId, threat: (typeof THREATS)[number]["id"]): string {
  const c = coverageOf(e, threat);
  return `${shortLevel(c)}${cellUncertain(c) ? " ?" : ""}${c.unsourced ? " †" : ""}`;
}

/** Percent with one decimal, or `nan`. */
const pct = (p: number | null | undefined) => (p == null ? "nan" : (Math.round(p * 1000) / 10).toFixed(1));

/** The paper's pgfplots tables: file name → contents. */
export function paperCsvs(top: Aggregate, random: Aggregate | null, csv: Csv): Array<[string, string]> {
  const aggs = [top, random].filter((a): a is Aggregate => a != null);
  const ecosystems = present(top);
  const index = (e: EcosystemId) => ecosystems.indexOf(e);

  // Adoption, latest release: one row per ecosystem, a column per signal and layer.
  const adoptionHeader = ["eco_index", "ecosystem", ...aggs.flatMap((a) => MATRIX_SIGNALS.flatMap((s) => [`${s}_${a.layer}`, `${s}_${a.layer}_lo`, `${s}_${a.layer}_hi`, `${s}_${a.layer}_n`, `${s}_${a.layer}_lower_bound`]))];
  const adoptionRows = ecosystems.map((e) => [
    index(e),
    ECOSYSTEM_LABEL[e],
    ...aggs.flatMap((a) =>
      MATRIX_SIGNALS.flatMap((s) => {
        const c = a.matrix.find((m) => m.ecosystem === e && m.signal === s);
        const none = !c || c.availability === "no_mechanism" || c.availability === "not_exposed" || (s === "identity_publish" && NO_UPLOAD.has(e));
        return none ? ["nan", "nan", "nan", c?.n ?? 0, 0] : [pct(c.pct), pct(c.lo), pct(c.hi), c.n, c.availability === "inferred" && c.u > 0 ? 1 : 0];
      }),
    ),
  ]);

  // Adoption over time: one row per quarter (and "Latest"), a column per ecosystem, per signal and layer.
  const quarters = [...top.quarters, "Latest"];
  const overTime: Array<[string, string]> = aggs.flatMap((a) =>
    MATRIX_SIGNALS.map((s): [string, string] => {
      const header = ["q_index", "quarter", ...ecosystems.flatMap((e) => [e, `${e}_n`])];
      const rows = quarters.map((q, i) => [
        i,
        q,
        ...ecosystems.flatMap((e) => {
          const av = reportAvailability(e, s).availability;
          const point = q === "Latest" ? a.matrix.find((m) => m.ecosystem === e && m.signal === s) : a.series.find((p) => p.quarter === q && p.ecosystem === e && p.signal === s);
          const none = av === "no_mechanism" || av === "not_exposed" || (s === "identity_publish" && NO_UPLOAD.has(e)) || !point || point.n === 0;
          return none ? ["nan", 0] : [pct(point.pct), point.n];
        }),
      ]);
      return [`adoption_over_time_${s}_${a.layer}.csv`, csv(header, rows)];
    }),
  );

  // Claim ladder: stacked shares per ecosystem and layer.
  const claimRows = aggs.flatMap((a) =>
    a.claims.map((c) => {
      const n = c.none + c.signed + c.sourceNamed + c.unknown;
      const f = (k: number) => pct(n ? k / n : null);
      return [index(c.ecosystem), ECOSYSTEM_LABEL[c.ecosystem], a.layer, n, c.none, c.signed, c.sourceNamed, c.unknown, f(c.none), f(c.signed), f(c.sourceNamed), f(c.unknown)];
    }),
  );

  // Downgrades.
  const downgradeRows = aggs.flatMap((a) => a.trustDowngrades.map((d) => [index(d.ecosystem), ECOSYSTEM_LABEL[d.ecosystem], a.layer, d.scope === "all releases" ? 0 : 1, d.n, d.t, d.withPriorEvidence, pct(d.pct), pct(d.lo), pct(d.hi)]));

  // Threat coverage: one row per cell, coordinates and a numeric level for a matrix plot.
  const LEVEL_CODE = { "n/a": -1, none: 0, "opt-in": 1, partial: 2, enforced: 3 } as const;
  const coverageRows = COVERAGE.filter((c) => ecosystems.includes(c.ecosystem))
    .sort((x, y) => index(x.ecosystem) - index(y.ecosystem) || x.threat.localeCompare(y.threat))
    .map((c) => [THREATS.findIndex((t) => t.id === c.threat), c.threat, index(c.ecosystem), ECOSYSTEM_LABEL[c.ecosystem], LEVEL_CODE[cellLevel(c)], shortLevel(c), cellUncertain(c) ? 1 : 0, c.unsourced ? 1 : 0]);

  const eligibleRows = aggs.flatMap((a) =>
    a.eligible.map((c) => [index(c.ecosystem), ECOSYSTEM_LABEL[c.ecosystem], a.layer, c.mechanism, c.launch ?? "nan", c.all.n, c.all.t, pct(c.all.pct), c.eligible.n, c.eligible.t, pct(c.eligible.pct), c.lowerBound ? 1 : 0]),
  );
  const activityRows = aggs.flatMap((a) => a.activity.map((c) => [index(c.ecosystem), ECOSYSTEM_LABEL[c.ecosystem], a.layer, c.n, c.t, c.u, pct(c.pct), pct(c.lo), pct(c.hi)]));

  return [
    ["adoption.csv", csv(adoptionHeader, adoptionRows)],
    ...overTime,
    ["claims.csv", csv(["eco_index", "ecosystem", "layer", "n", "none", "signed", "source_named", "unknown", "none_pct", "signed_pct", "source_named_pct", "unknown_pct"], claimRows)],
    ["downgrades.csv", csv(["eco_index", "ecosystem", "layer", "lower_bound", "n", "downgrades", "had_earlier_evidence", "pct", "pct_lo", "pct_hi"], downgradeRows)],
    ["coverage.csv", csv(["threat_index", "threat", "eco_index", "ecosystem", "level_code", "level", "uncertain", "unsourced"], coverageRows)],
    ["eligible.csv", csv(["eco_index", "ecosystem", "layer", "mechanism", "launch", "all_n", "all_true", "all_pct", "eligible_n", "eligible_true", "eligible_pct", "lower_bound"], eligibleRows)],
    ["activity.csv", csv(["eco_index", "ecosystem", "layer", "n", "inactive", "undated", "pct", "pct_lo", "pct_hi"], activityRows)],
  ];
}
