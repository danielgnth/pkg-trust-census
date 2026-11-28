/**
 * Report stage: renders `aggregate.json` plus the raw tables into the files a reader uses —
 * a landing page with every chart, a paste-ready Markdown matrix, an at-a-glance run summary,
 * CSVs, and SVG charts.
 *
 * Output goes to data/out/{snapshot}/ and is committed: the results site is built from it.
 */

import { citeLinks, citeUrls } from "../sources/index.ts";
import { stringify } from "csv-stringify/sync";
import { and, asc, eq } from "drizzle-orm";
import { mkdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { ECOSYSTEMS, MATRIX_SIGNALS, type EcosystemId, type SampleLayer, type SignalId, type SignalValue } from "../types.ts";
import type { Db } from "../db/open.ts";
import { advisories, advisoryMatches, packageVersions, packageWithdrawals, packages, sampleMembers, versionSignals } from "../db/schema.ts";
import { aggregatePath, outDir, type Aggregate } from "./aggregate.ts";
import { adoptionOverviewSvg, adoptionSvg, advisoriesSvg, baselineSvg, claimsSvg, coverageSvg, downgradesSvg, layersSvg, matrixSvg, measurable, policiesSvg, pqcSvg, publishAuthSvg, sigstoreSvg, withdrawalsSvg } from "../report/charts.ts";
import { TRUST_LEVEL_LABEL, paperCsvs, paperMarkdown } from "../report/paper.ts";
import { TRUST_HISTORY } from "../extract/trust.ts";
import { ECOSYSTEM_LABEL, LAYER_LABEL, NO_UPLOAD, PUBLISH_CREDENTIAL, SHARED_MECHANISM, SIGNAL_LABEL, WITHDRAWAL_BLIND, WITHDRAWAL_LABEL, cellText, intervalText, pctSmall, pctText } from "../report/labels.ts";
import { coverageCsv, coverageMarkdown } from "../report/coverage.ts";
import { isDowngrade, type TrustLevel } from "../extract/trust.ts";
import { claimLevel, reportAvailability, type StoredValue } from "./derived.ts";
import { BASELINE, BASELINE_PROPERTIES, BASELINE_VERIFIED, baselineOf, type BaselineFact } from "../facts/baseline.ts";
import { SIGSTORE, SIGSTORE_SIGNAL, bestClient, sigstoreOf, type SigstoreFact } from "../facts/sigstore.ts";
import { PQC, PQC_LAYERS, PQC_VERIFIED, pqcOf, type PqcStatus } from "../facts/pqc.ts";
import { POLICIES, POLICIES_VERIFIED, POLICY_PROPERTIES, policyOf } from "../facts/policies.ts";
import { ADVISORY_NOTES } from "../facts/advisories.ts";
import { aliasGroups, databaseOf } from "../advisories/osv.ts";
import { purlOf } from "../advisories/purl.ts";
import { sbomJson } from "../report/sbom.ts";
import { requestSummary } from "../report/requests.ts";
import { registryCsv, registryMarkdown } from "../report/registry.ts";
import { storedRegistryAttestations } from "../bigquery/registry.ts";
import { layerMembers, snapshotLayers } from "./rank.ts";
import { LAYERS_FILES, drawJson, drawRecords, layersCsv, layersMarkdown, overlap } from "../report/layers.ts";

export interface ReportResult {
  dir: string;
  files: string[];
}

export async function runReport(db: Db, snapshotId: string, layer: SampleLayer = "top"): Promise<ReportResult> {
  const file = Bun.file(aggregatePath(snapshotId, layer));
  if (!(await file.exists())) throw new Error(`no ${layer} aggregate for ${snapshotId} — run \`aggregate\` first`);
  const agg = (await file.json()) as Aggregate;
  const members = layerMembers(db, snapshotId, layer);

  const dir = outDir(snapshotId, layer);
  await mkdir(join(dir, "charts"), { recursive: true });
  if (layer === "top") await mkdir(join(dir, "paper"), { recursive: true });
  const compared = layer === "top" && snapshotLayers(db, snapshotId).includes("random");
  // The whole-registry layer, when its query has run (`cli registry`, behind a Google login).
  const registry = layer === "top" ? await storedRegistryAttestations(snapshotId) : null;
  // The coverage matrix shows both samples' adoption; aggregate has run for every layer before report.
  const randomFile = Bun.file(aggregatePath(snapshotId, "random"));
  const randomAgg = layer === "top" && (await randomFile.exists()) ? ((await randomFile.json()) as Aggregate) : null;
  const files: Array<[string, string]> = [
    ["README.md", readmeMarkdown(agg, compared, registry != null)],
    ["matrix.md", matrixMarkdown(agg)],
    ["summary.md", summaryMarkdown(agg)],
    ["matrix.csv", matrixCsv(agg)],
    ["trust_downgrades.csv", trustDowngradesCsv(db, snapshotId, members)],
    ["claims.csv", claimsCsv(db, snapshotId, members)],
    ["baseline.md", baselineMarkdown(agg, true)],
    ["baseline.csv", baselineCsv()],
    ["charts/baseline.svg", baselineSvg(agg)],
    ["policies.md", policiesMarkdown(agg, true)],
    ["policies.csv", policiesCsv()],
    ["charts/policies.svg", policiesSvg(agg)],
    ["withdrawals.csv", withdrawalsCsv(db, snapshotId, members)],
    ["charts/withdrawals.svg", withdrawalsSvg(agg)],
    ["advisories.md", advisoriesMarkdown(agg, true)],
    ["advisories.csv", advisoriesCsv(db, snapshotId, members)],
    ["charts/advisories.svg", advisoriesSvg(agg)],
    ["sbom.cdx.json", sbomJson(db, snapshotId, agg.asOf, members)],
    ["sigstore.md", sigstoreMarkdown(agg, true)],
    ["sigstore.csv", sigstoreCsv()],
    ["charts/sigstore.svg", sigstoreSvg(agg)],
    ["pqc.md", pqcMarkdown(agg, true)],
    ["pqc.csv", pqcCsv()],
    ["charts/pqc.svg", pqcSvg(agg)],
    ["timeseries.csv", seriesCsv(agg)],
    ["packages.csv", packagesCsv(db, snapshotId, layer)],
    ["signals.csv", signalsCsv(db, snapshotId, members)],
    ["charts/matrix.svg", matrixSvg(agg)],
    ["charts/publish-auth.svg", publishAuthSvg(agg)],
    ["charts/adoption.svg", adoptionOverviewSvg(agg)],
    ...MATRIX_SIGNALS.map((s): [string, string] => [`charts/adoption-${s}.svg`, adoptionSvg(agg, s)]),
  ];

  if (layer === "top") {
    files.push(
      ["paper.md", paperMarkdown(agg, randomAgg)],
      ...paperCsvs(agg, randomAgg, csv).map(([name, body]): [string, string] => [`paper/${name}`, body]),
      ["charts/claims.svg", claimsSvg(agg, randomAgg)],
      ["charts/downgrades.svg", downgradesSvg(agg, randomAgg)],
      ["coverage.md", coverageMarkdown(agg, randomAgg, dir)],
      ["coverage.csv", coverageCsv(agg, randomAgg, csv)],
      ["charts/coverage.svg", coverageSvg(agg, randomAgg)],
    );
    const requests = await requestSummary(snapshotId);
    if (requests) files.push(["requests.json", JSON.stringify(requests, null, 2) + "\n"]);
    if (registry) files.push(["registry.md", registryMarkdown(registry, randomAgg, agg.quarters, snapshotId)], ["registry.csv", registryCsv(registry, csv)]);
  }
  for (const [name, body] of files) await Bun.write(join(dir, name), body);
  return { dir, files: files.map(([name]) => name) };
}

/** `layers.md`, `layers.csv`, `charts/layers.svg` and the draw record, once both samples have been aggregated. */
export async function runLayersReport(db: Db, snapshotId: string): Promise<ReportResult | null> {
  const [top, random] = [Bun.file(aggregatePath(snapshotId, "top")), Bun.file(aggregatePath(snapshotId, "random"))];
  if (!(await top.exists()) || !(await random.exists())) return null;
  const [t, r] = [(await top.json()) as Aggregate, (await random.json()) as Aggregate];
  const draws = await drawRecords(db, snapshotId);
  const dir = outDir(snapshotId);
  await mkdir(join(dir, "charts"), { recursive: true });
  const files: Array<[string, string]> = [
    [LAYERS_FILES.markdown, layersMarkdown(t, r, overlap(db, snapshotId), draws)],
    [LAYERS_FILES.csv, layersCsv(t, r, csv)],
    [LAYERS_FILES.draw, drawJson(snapshotId, draws)],
    ["charts/layers.svg", layersSvg(t, r)],
  ];
  for (const [name, body] of files) await Bun.write(join(dir, name), body);
  return { dir, files: files.map(([name]) => name) };
}

/**
 * The snapshot's landing page: every chart in reading order, linking to the detailed tables.
 * Named README.md so GitHub renders it below the folder listing; the results site serves it as
 * its home page, with the charts inlined.
 */
export function readmeMarkdown(agg: Aggregate, compared = false, registry = false): string {
  const chart = (name: string, alt: string) => [`![${alt}](charts/${name}.svg)`, ""];
  const sample =
    agg.layer === "random"
      ? ["A uniform random sample of each registry's active packages; the method is in the [comparison with the top sample](../layers.md).", ""]
      : compared
        ? ["The top packages of each registry. A random sample of active packages is reported [beside it](random/README.md), and the two are [compared](layers.md).", ""]
        : [];
  return [
    `# Results — snapshot ${agg.snapshotId}${agg.layer === "top" ? "" : `, ${LAYER_LABEL[agg.layer]}`}`,
    "",
    `As of ${agg.asOf}. Coverage, error rate and headline numbers are in the [run summary](summary.md).`,
    "",
    ...sample,
    "> **Note:** This project was developed with AI assistance (Claude Code) under the author's direction.",
    "> Every detection rule is documented in the methodology and traceable to the registry response it was",
    "> read from, and every curated claim quotes an archived source, so results can be checked independently.",
    "> Please verify findings before relying on them.",
    "",
    ...(agg.layer === "top"
      ? [
          "## Threat coverage",
          "",
          ...chart("coverage", "Threat coverage per attacker entry point"),
          "Mechanisms, levels, who has to act, measured adoption and sources for every cell: [threat coverage](coverage.md).",
          "",
        ]
      : ["The threat coverage matrix, with this sample's adoption beside the top sample's, is on the [top sample's page](../coverage.md).", ""]),
    ...(agg.layer === "top" ? ["Every number the paper uses, top and random side by side: [paper dimensions](paper.md) (pgfplots tables in [`paper/`](paper/)).", ""] : []),
    "## Trusted publishing and signed claim strength",
    "",
    ...chart("matrix", "Census adoption matrix"),
    "The [adoption matrix](matrix.md) as a table, with what each inferred cell is inferred from.",
    "",
    ...(agg.layer === "top"
      ? [...chart("claims", "Signed claim strength, top and random"), ...chart("downgrades", "Trust downgrades, top and random")]
      : []),
    ...(compared
      ? [
          "## Top vs. random active packages",
          "",
          ...chart("layers", "Top vs. random sample adoption"),
          "Full table, 95% Wilson intervals and draw record: [top and random samples](layers.md).",
          "",
        ]
      : []),
    "## Publishing credential",
    "",
    ...chart("publish-auth", "Trusted publishing and the publishing credential"),
    "## Adoption over time",
    "",
    ...chart("adoption", "Trust-mechanism adoption over time"),
    ...MATRIX_SIGNALS.flatMap((s) => chart(`adoption-${s}`, `${SIGNAL_LABEL[s]} adoption per quarter`)),
    "## Registry baseline",
    "",
    ...chart("baseline", "Registry baseline"),
    "Notes and sources for every cell: [registry baseline](baseline.md).",
    "",
    "## Governance and containment",
    "",
    ...chart("policies", "Governance and containment"),
    "Notes and sources for every cell: [governance and containment](policies.md).",
    "",
    "## Withdrawals",
    "",
    ...chart("withdrawals", "Withdrawn versions"),
    "Per package, with the version numbers: [withdrawals.csv](withdrawals.csv).",
    "",
    "## Known advisories",
    "",
    ...chart("advisories", "Known advisories"),
    "Malware reports, which databases list each vulnerability and how late, and the method: [known advisories](advisories.md).",
    "",
    "## Sigstore",
    "",
    ...chart("sigstore", "Sigstore support"),
    "Notes and sources for every cell: [Sigstore](sigstore.md).",
    ...(registry ? ["Across every package of four registries, from deps.dev: [whole registry](registry.md)."] : []),
    "",
    "## Post-quantum exposure",
    "",
    ...chart("pqc", "Post-quantum exposure"),
    "Notes and sources for every cell: [post-quantum exposure](pqc.md).",
    "",
    "## Data",
    "",
    "| File | Contents |",
    "|---|---|",
    "| [packages.csv](packages.csv) | The sampled packages |",
    "| [signals.csv](signals.csv) | Every signal with its evidence, rule and the responses it was read from |",
    "| [matrix.csv](matrix.csv) | Ecosystem × signal adoption |",
    "| [timeseries.csv](timeseries.csv) | Signal adoption per quarter |",
    ...(agg.layer === "top" ? ["| [coverage.csv](coverage.csv) | Threat coverage: every mechanism per ecosystem and entry point, with its level, measured adoption and sources |"] : []),
    "| [trust_downgrades.csv](trust_downgrades.csv) | Packages whose latest release has weaker trust evidence than an earlier one |",
    "| [claims.csv](claims.csv) | Every stored release's signed claim level, with the repository, commit and workflow its claim names |",
    "| [baseline.csv](baseline.csv), [policies.csv](policies.csv), [sigstore.csv](sigstore.csv), [pqc.csv](pqc.csv) | The curated tables, with their sources |",
    "| [withdrawals.csv](withdrawals.csv) | Versions yanked, unpublished, deprecated or retracted, per package |",
    "| [advisories.csv](advisories.csv) | Every OSV record matched to a sampled or withdrawn version, with its purl and dates |",
    "| [sbom.cdx.json](sbom.cdx.json) | CycloneDX SBOM: the latest version of every sampled package and its known vulnerabilities |",
    "| [aggregate.json](aggregate.json) | Everything above, as the report stage reads it |",
    ...(agg.layer === "top" ? ["| [requests.json](requests.json) | Responses per host and status, and the sha256 of the full request manifest published with the cache |"] : []),
    "",
  ].join("\n");
}

export function matrixMarkdown(agg: Aggregate): string {
  const ecosystems = ECOSYSTEMS.filter((e) => agg.matrix.some((c) => c.ecosystem === e));
  const header = `| | ${MATRIX_SIGNALS.map((s) => SIGNAL_LABEL[s]).join(" | ")} |`;
  const rule = `|---|${MATRIX_SIGNALS.map(() => "---").join("|")}|`;
  const shared = (e: EcosystemId, s: string) => SHARED_MECHANISM.some((g) => g.ecosystem === e && (g.signals as string[]).includes(s));
  const rows = ecosystems.map((e) => {
    const cells = MATRIX_SIGNALS.map((s) => {
      const c = agg.matrix.find((m) => m.ecosystem === e && m.signal === s);
      return c ? `${cellText(c)}${shared(e, s) ? " ⇄" : ""}` : "";
    });
    return `| **${ECOSYSTEM_LABEL[e]}** | ${cells.join(" | ")} |`;
  });

  return [
    `### Trust-signal adoption among ${LAYER_LABEL[agg.layer]}, latest version (snapshot ${agg.snapshotId})`,
    "",
    header,
    rule,
    ...rows,
    "",
    "Percentages are true / all sampled packages with an extracted latest version, so `unknown` counts as not adopted.",
    "Brackets give the 95% Wilson interval.",
    "`≥` marks an inferred signal, where the figure is a lower bound. *No mechanism*: the ecosystem has no such",
    "feature. *Not exposed*: the feature exists but the registry's public API does not reveal who uses it.",
    "*Mandatory*: required registry-wide by policy.",
    "",
    "Inferred cells, and what they are inferred from:",
    "",
    ...agg.matrix
      .filter((c) => c.availability === "inferred" && (MATRIX_SIGNALS as readonly string[]).includes(c.signal))
      .map((c) => {
        const f = reportAvailability(c.ecosystem, c.signal);
        return `- **${ECOSYSTEM_LABEL[c.ecosystem]} · ${SIGNAL_LABEL[c.signal]}**: ${f.detectionMethod}.${f.notes ? ` ${f.notes}` : ""}`;
      }),
    "",
    "⇄ marks columns read from one mechanism. They move together and are one piece of evidence, not two:",
    "",
    ...SHARED_MECHANISM.filter((g) => agg.matrix.some((c) => c.ecosystem === g.ecosystem)).map(
      (g) => `- **${ECOSYSTEM_LABEL[g.ecosystem]}**: ${g.signals.map((s) => SIGNAL_LABEL[s]).join(" and ")} are both read from ${g.mechanism}.`,
    ),
    "",
    "*Signed* and *Source named* are the signed-claim ladder (none < signed < source named), derived from the stored signals",
    `and claim columns when aggregating ([methodology](${relative(outDir(agg.snapshotId, agg.layer), "docs/methodology.md")}#census-dimensions)): *Signed* is any signature, whatever`,
    "its content names (Maven's PGP `.asc`, present but not verified, included); *Source named* is a Sigstore certificate or",
    "npm SLSA statement naming repository and commit. MFA is a registry policy (governance table; RubyGems' per-gem flag is",
    "footnote data there), and registry integrity is entry point (F) of the threat coverage matrix. The stored signals stay",
    "in `signals.csv` with their evidence, and each release's claim in `claims.csv`.",
    "",
  ].join("\n");
}

export function summaryMarkdown(agg: Aggregate): string {
  const cov = agg.coverage;
  // Names that turned out to be no package are out of the population, not failures.
  const sampled = cov.reduce((a, c) => a + c.sampled - c.notPackages, 0);
  const extracted = cov.reduce((a, c) => a + c.extracted, 0);
  const failed = sampled - extracted;
  const rate = sampled ? failed / sampled : 0;
  const notPackages = cov.reduce((a, c) => a + c.notPackages, 0);

  const coverageRows = cov.map(
    (c) =>
      `| ${ECOSYSTEM_LABEL[c.ecosystem]} | ${c.rankFrame} | ${c.sampled} | ${c.notPackages} | ${c.fetched} | ${c.fetchErrors} | ${c.extracted} | ${c.extractErrors} |`,
  );

  // Headline: the latest-version figure for every measurable cell, with its 2024Q1 value.
  const first = agg.quarters[0];
  const headlines: string[] = [];
  for (const s of MATRIX_SIGNALS) {
    for (const e of measurable(agg, s)) {
      const c = agg.matrix.find((m) => m.ecosystem === e && m.signal === s)!;
      const then = agg.series.find((p) => p.quarter === first && p.ecosystem === e && p.signal === s);
      headlines.push(
        `| ${SIGNAL_LABEL[s]} | ${ECOSYSTEM_LABEL[e]} | ${c.availability} | ${pctText(c.pct)} | ${c.u} | ${then ? `${pctText(then.pct)} (n=${then.n})` : "–"} |`,
      );
    }
  }

  return [
    `# Run summary — snapshot ${agg.snapshotId}${agg.layer === "top" ? "" : `, ${LAYER_LABEL[agg.layer]}`}`,
    "",
    `As of ${agg.asOf} · generated ${agg.generatedAt}`,
    "",
    `**${extracted}/${sampled} packages extracted · error rate ${(rate * 100).toFixed(1)}%** ${rate < 0.05 ? "(within the < 5% target)" : "(**above the 5% target** — review errors before using these numbers)"}`,
    "",
    "## Coverage",
    "",
    "| Ecosystem | Ranked by | Sampled | No package | Fetched | Fetch errors | Extracted | Extract errors |",
    "|---|---|---:|---:|---:|---:|---:|---:|",
    ...coverageRows,
    "",
    ...(notPackages
      ? [
          "*No package*: sampled names the registry serves nothing installable under (npm: only its security holding package",
          "`0.0.1-security` is left). They are left out of every count below; see the methodology's random sample.",
          "",
        ]
      : []),
    publishAuthMarkdown(agg),
    trustDowngradesMarkdown(agg),
    baselineMarkdown(agg, false),
    policiesMarkdown(agg, false),
    withdrawalsMarkdown(agg),
    advisoriesMarkdown(agg, false),
    sigstoreMarkdown(agg, false),
    pqcMarkdown(agg, false),
    "## Headline numbers",
    "",
    `Latest version, against the ${first ?? "first"} quarter anchor. Cells with no mechanism or not exposed are omitted; see matrix.md.`,
    "",
    "| Signal | Ecosystem | Availability | Latest | Unknown | " + (first ?? "First quarter") + " |",
    "|---|---|---|---:|---:|---:|",
    ...headlines,
    "",
    matrixMarkdown(agg),
  ].join("\n");
}

/**
 * The publishing-credential view: the trusted-publishing field's three values read the other way
 * round (trusted publisher, account credential, unknown). Not a separate signal.
 */
export function publishAuthMarkdown(agg: Aggregate): string {
  const rows = ECOSYSTEMS.flatMap((e) => {
    const c = agg.matrix.find((m) => m.ecosystem === e && m.signal === "identity_publish");
    if (!c) return [];
    if (NO_UPLOAD.has(e)) return [`| **${ECOSYSTEM_LABEL[e]}** | – | – | – | ${PUBLISH_CREDENTIAL[e]} |`];
    const share = (k: number) => (c.n ? `${pctText(k / c.n)} (${k})` : "–");
    const bound = c.availability === "inferred" && c.u > 0 ? "≥ " : "";
    return [`| **${ECOSYSTEM_LABEL[e]}** | ${bound}${share(c.t)} | ${share(c.f)} | ${share(c.u)} | ${PUBLISH_CREDENTIAL[e]} |`];
  });
  return [
    `### Publishing credential of the latest releases (snapshot ${agg.snapshotId})`,
    "",
    "The trusted-publishing field read the other way round, not a separate signal.",
    "",
    "| Platform | Trusted publisher | Account credential | Unknown | Account credential means |",
    "|---|---:|---:|---:|---|",
    ...rows,
    "",
    "No response shows whether an account credential was a token or a login session, or whether it was long-lived or",
    "expiring, so the census does not tell them apart. PyPI and RubyGems uploads without an attestation are unknown, so",
    "their trusted-publisher cells are lower bounds.",
    "",
  ].join("\n");
}

/** Latest releases with weaker trust evidence than an earlier one (pnpm's no-downgrade rule, on the paper's ladder). */
export function trustDowngradesMarkdown(agg: Aggregate): string {
  if (agg.trustDowngrades.length === 0) return "";
  const left = ECOSYSTEMS.filter((e) => agg.coverage.some((c) => c.ecosystem === e)).flatMap((e) => {
    const h = TRUST_HISTORY[e];
    return h.scope == null ? [`${ECOSYSTEM_LABEL[e]} (${h.why})`] : [];
  });
  return [
    `### Trust downgrades of the latest release (snapshot ${agg.snapshotId})`,
    "",
    "| Platform | History | Latest release weaker than an earlier one | Packages with earlier trust evidence | Transitions |",
    "|---|---|---:|---:|---|",
    ...agg.trustDowngrades.map((d) => {
      const transitions = Object.entries(d.transitions).map(([k, n]) => `${k.replace(/[a-z_]+/g, (l) => TRUST_LEVEL_LABEL[l as TrustLevel] ?? l)}: ${n}`).join("; ") || "–";
      return `| **${ECOSYSTEM_LABEL[d.ecosystem]}** | ${d.scope} | ${d.scope === "stored releases" ? "≥ " : ""}${pctText(d.pct)} (${d.t}/${d.n}) ${intervalText(d.lo, d.hi)} | ${d.withPriorEvidence} | ${transitions} |`;
    }),
    "",
    "The ladder: none < signed < source named < trusted publisher with source named < staged publish, compared by publish",
    "date; for a stable release, pre-releases are left out of its history. npm's levels are pnpm's `trustPolicy:",
    "no-downgrade`. crates.io's trusted publishing is an unsigned registry record, its own level above none. On PyPI and",
    "RubyGems a downgrade means the attestation was lost. Maven's history is its stored quarter anchors only (a lower bound).",
    ...(left.length ? [`Left out, one level only: ${left.join("; ")}.`] : []),
    "The packages are in `trust_downgrades.csv`.",
    "",
  ].join("\n");
}

const BASELINE_SYMBOL: Record<BaselineFact["value"], string> = { yes: "✓ yes", partial: "◐ partial", no: "✗ no", "n/a": "– n/a" };

/**
 * The registry baseline: what each ecosystem's default toolchain does against tampering and
 * bad releases. Ecosystem-level and curated, so it is not part of the per-package score.
 */
export function baselineMarkdown(agg: Aggregate, withNotes: boolean): string {
  const ecosystems = presentIn(agg);
  const cell = (b: BaselineFact) => `${BASELINE_SYMBOL[b.value]}${b.since ? ` (since ${b.since})` : ""}`;
  const lines = [
    `### Registry baseline (default toolchain, verified ${BASELINE_VERIFIED})`,
    "",
    `| | ${BASELINE_PROPERTIES.map((p) => p.label).join(" | ")} |`,
    `|---|${BASELINE_PROPERTIES.map(() => "---").join("|")}|`,
    ...ecosystems.map(
      (e) => `| **${ECOSYSTEM_LABEL[e]}** | ${BASELINE_PROPERTIES.map((p) => cell(baselineOf(e, p.id))).join(" | ")} |`,
    ),
    "",
    "What each column asks:",
    "",
    ...BASELINE_PROPERTIES.map((p) => `- **${p.label}**: ${p.question}`),
    "",
    "Protections against tampering and bad releases, complementing the per-release signals, which measure whether",
    "an outsider can verify who published a release and from what source. These describe ecosystem defaults, not the",
    "sampled packages. *since* marks a value that changed recently, so the backfill quarters predate it. The threat",
    "coverage matrix maps them to the attacker entry points they address.",
    "",
  ];
  if (!withNotes) return lines.join("\n");

  lines.push("#### Notes and sources", "");
  for (const p of BASELINE_PROPERTIES) {
    lines.push(`**${p.label}**`, "");
    for (const e of ecosystems) {
      const b = baselineOf(e, p.id);
      const links = citeLinks(b.sources, outDir(agg.snapshotId, agg.layer));
      lines.push(`- ${ECOSYSTEM_LABEL[e]}: ${b.value}. ${b.note} ${links}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

const SIGSTORE_STATUS: Record<SigstoreFact["status"], string> = { yes: "✓ yes", planned: "◐ planned", no: "✗ no" };

/**
 * Which registries accept Sigstore bundles, who checks them, and the nearest equivalent
 * where there is none. Ecosystem-level and curated, like the baseline.
 */
export function sigstoreMarkdown(agg: Aggregate, withNotes: boolean): string {
  const ecosystems = presentIn(agg);
  const using = SIGSTORE.filter((s) => s.status === "yes" && ecosystems.includes(s.ecosystem));
  const lines = [
    `### Sigstore across registries (verified ${BASELINE_VERIFIED})`,
    "",
    `${using.length} of ${ecosystems.length} registries accept Sigstore bundles (${using.map((s) => ECOSYSTEM_LABEL[s.ecosystem]).join(", ")}), all logged in the`,
    "public Rekor instance. In the adoption matrix each bundle counts as a publisher signature (the share below is the",
    "per-release transparency-log signal, which on these four registries is the bundle itself).",
    "",
    "| | Sigstore | Since | Latest releases with a bundle | Registry verifies on upload | Best install client | Source binding | Nearest equivalent |",
    "|---|---|---|---:|---|---|---|---|",
    ...ecosystems.map((e) => {
      const f = sigstoreOf(e);
      const c = agg.matrix.find((m) => m.ecosystem === e && m.signal === SIGSTORE_SIGNAL);
      const share = f.status === "yes" && c ? `${pctText(c.pct)} (${c.t}/${c.n})` : "–";
      const best = bestClient(f);
      const client = best.verifies === "n/a" ? "n/a" : `${best.verifies} (${best.client})`;
      return `| **${ECOSYSTEM_LABEL[e]}** | ${SIGSTORE_STATUS[f.status]} | ${f.since ?? "–"} | ${share} | ${f.registryVerifies} | ${client} | ${f.sourceBinding.kind}${f.sourceBinding.uncertain ? " (?)" : ""} | ${f.similar} |`;
    }),
    "",
    ...attestationDetailMarkdown(agg),
    "No install client checks Sigstore bundles by default, including newer ones (uv, pnpm, Yarn, Bun, Gradle).",
    "The only check is npm's opt-in `npm audit signatures`, run after install.",
    "",
    "*Source binding*: how a release is bound to the commit it was built from. *Signed claim*: the build workflow signs a",
    "statement naming repository and commit that a consumer can verify (opt-in per release). *Registry record*: the registry",
    "stores the commit from the CI's OIDC token, which a consumer cannot verify. *By construction*: there is no separate build",
    "artifact; the registry or proxy serves the repository content at the tagged commit. (?) marks a binding the curated",
    "sources do not state outright; the notes say what the data shows.",
    "",
  ];
  if (!withNotes) return lines.join("\n");

  lines.push("#### What is signed, and sources", "");
  for (const e of ecosystems) {
    const f = sigstoreOf(e);
    const links = citeLinks(f.sources, outDir(agg.snapshotId, agg.layer));
    lines.push(`- **${ECOSYSTEM_LABEL[e]}**: ${f.signs} ${links}`);
  }
  lines.push("", "#### Source binding", "");
  for (const e of ecosystems) {
    const b = sigstoreOf(e).sourceBinding;
    lines.push(`- **${ECOSYSTEM_LABEL[e]}: ${b.kind}.** ${b.note}${b.uncertain ? ` *Uncertain:* ${b.uncertain}` : ""} ${citeLinks(b.sources, outDir(agg.snapshotId, agg.layer))}`);
  }
  lines.push("", "#### Install clients", "", "| Ecosystem | Client | Checks bundles | Note |", "|---|---|---|---|");
  for (const e of ecosystems) {
    for (const c of sigstoreOf(e).clients) {
      lines.push(`| ${ECOSYSTEM_LABEL[e]} | ${c.client} | ${c.verifies} | ${c.note} ${citeLinks(c.sources, outDir(agg.snapshotId, agg.layer))} |`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

const PQC_SYMBOL: Record<PqcStatus, string> = { safe: "✓", partial: "◐", vulnerable: "✗", weak: "⚠", "n/a": "–" };

/**
 * Post-quantum exposure per ecosystem and layer: which primitive each mechanism rests on,
 * and whether a cryptographically relevant quantum computer would break it.
 */
export function pqcMarkdown(agg: Aggregate, withNotes: boolean): string {
  const ecosystems = presentIn(agg);
  const lines = [
    `### Post-quantum exposure (verified ${PQC_VERIFIED}, TLS measured live)`,
    "",
    `| | ${PQC_LAYERS.map((l) => l.label).join(" | ")} |`,
    `|---|${PQC_LAYERS.map(() => "---").join("|")}|`,
    ...ecosystems.map((e) => `| **${ECOSYSTEM_LABEL[e]}** | ${PQC_LAYERS.map((l) => {
      const p = pqcOf(e, l.id);
      return p.status === "n/a" ? "–" : `${PQC_SYMBOL[p.status]} ${p.primitive}`;
    }).join(" | ")} |`),
    "",
    "✓ post-quantum safe (hash ≥ 256 bits or symmetric secret) · ◐ partly (hash-chained log with classical",
    "checkpoint signatures, hybrid TLS with classical certificates, TOTP beside WebAuthn) · ✗ broken by a quantum",
    "computer (RSA, ECDSA, EdDSA) · ⚠ weak already (SHA-1, MD5) · – not used.",
    "",
    "Every signature in every ecosystem is classical, Sigstore included (its ML-DSA instance is targeted for",
    "mid-2027). What is already post-quantum safe is the hashing: lockfile and index hashes everywhere except",
    "Maven (SHA-1) and Packagist (git SHA-1), and the Merkle trees under Rekor and sum.golang.org.",
    "",
  ];
  if (!withNotes) return lines.join("\n");

  lines.push("#### Notes and sources", "");
  for (const l of PQC_LAYERS) {
    lines.push(`**${l.label}**: ${l.question}`, "");
    for (const e of ecosystems) {
      const p = pqcOf(e, l.id);
      const links = citeLinks(p.sources, outDir(agg.snapshotId, agg.layer));
      lines.push(`- ${ECOSYSTEM_LABEL[e]}: ${p.primitive} (${p.status}). ${p.note} ${links}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function pqcCsv(): string {
  return csv(
    ["ecosystem", "layer", "primitive", "status", "note", "sources"],
    PQC.map((p) => [p.ecosystem, p.layer, p.primitive, p.status, p.note, citeUrls(p.sources)]),
  );
}

function sigstoreCsv(): string {
  return csv(
    ["ecosystem", "status", "since", "registry_verifies", "best_client", "best_client_verifies", "clients", "signs", "similar", "source_binding", "source_binding_note", "source_binding_uncertain", "sources", "source_binding_sources"],
    SIGSTORE.map((s) => {
      const best = bestClient(s);
      const clients = s.clients.map((c) => `${c.client}: ${c.verifies}`).join("; ");
      const b = s.sourceBinding;
      return [s.ecosystem, s.status, s.since ?? null, s.registryVerifies, best.client, best.verifies, clients, s.signs, s.similar, b.kind, b.note, b.uncertain ?? null, citeUrls(s.sources), citeUrls(b.sources)];
    }),
  );
}

/**
 * Governance (keeping malicious packages out) and containment (what happens after a bad
 * release), as registry rules. Ecosystem-level and curated, like the baseline.
 */
export function policiesMarkdown(agg: Aggregate, withNotes: boolean): string {
  const ecosystems = presentIn(agg);
  const cell = (b: { value: BaselineFact["value"]; since?: string }) => `${BASELINE_SYMBOL[b.value]}${b.since ? ` (since ${b.since})` : ""}`;
  const lines = [
    `### Registry governance and containment (verified ${POLICIES_VERIFIED})`,
    "",
    `| | ${POLICY_PROPERTIES.map((p) => p.label).join(" | ")} |`,
    `|---|${POLICY_PROPERTIES.map(() => "---").join("|")}|`,
    ...ecosystems.map((e) => `| **${ECOSYSTEM_LABEL[e]}** | ${POLICY_PROPERTIES.map((p) => cell(policyOf(e, p.id))).join(" | ")} |`),
    "",
    "What each column asks:",
    "",
    ...POLICY_PROPERTIES.map((p) => `- **${p.label}** (${p.group}): ${p.question}`),
    "",
    ...rubygemsMfaNote(agg),
  ];
  if (!withNotes) return lines.join("\n");

  lines.push("#### Notes and sources", "");
  for (const p of POLICY_PROPERTIES) {
    lines.push(`**${p.label}**`, "");
    for (const e of ecosystems) {
      const b = policyOf(e, p.id);
      const links = citeLinks(b.sources, outDir(agg.snapshotId, agg.layer));
      lines.push(`- ${ECOSYSTEM_LABEL[e]}: ${b.value}${b.since ? ` (since ${b.since})` : ""}. ${b.note} ${links}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/**
 * RubyGems is the one registry where an MFA requirement is visible per release: the publisher's
 * `metadata.rubygems_mfa_required`. A RubyGems-only observation, not cross-registry adoption.
 */
function rubygemsMfaNote(agg: Aggregate): string[] {
  const c = agg.matrix.find((m) => m.ecosystem === "rubygems" && m.signal === "mfa_enforced");
  if (!c || c.n === 0) return [];
  return [
    `RubyGems only: ${pctText(c.pct)} (${c.t}/${c.n}) ${intervalText(c.lo, c.hi)} of the sampled latest releases (${LAYER_LABEL[agg.layer]}) set`,
    "`metadata.rubygems_mfa_required`, so they and later versions can be pushed only by an owner with MFA. No other",
    "registry shows an MFA requirement per release, so this is not compared across registries.",
    "",
  ];
}

/**
 * What the latest releases' Sigstore attestations carry: an SLSA provenance predicate or another
 * (PyPI's publish predicate, a bare message signature), and whether they name the source commit.
 */
function attestationDetailMarkdown(agg: Aggregate): string[] {
  const rows = (agg.attestations ?? []).filter((d) => d.attested > 0);
  if (rows.length === 0) return [];
  const n = (k: number, unknown: number) => `${k}${unknown ? ` (+${unknown} unknown)` : ""}`;
  return [
    `Latest releases with a Sigstore attestation, by what it carries (${LAYER_LABEL[agg.layer]}):`,
    "",
    "| | With an attestation | SLSA provenance predicate | Other predicate or bare signature | Names the source commit | Names none |",
    "|---|---:|---:|---:|---:|---:|",
    ...rows.map((d) => `| **${ECOSYSTEM_LABEL[d.ecosystem]}** | ${d.attested} | ${n(d.slsa, d.predicateUnknown)} | ${d.otherPredicate} | ${n(d.withCommit, d.commitUnknown)} | ${d.withoutCommit} |`),
    "",
    "In this snapshot's cache, every PyPI attestation uses PyPI's publish predicate (`https://docs.pypi.org/attestations/publish/v1`),",
    "every RubyGems one is a bare message signature, and npm accepts only SLSA provenance; a commit is named by the Fulcio",
    "certificate's source repository digest (PyPI, RubyGems, Maven; Google Cloud publishers on PyPI name none) or by npm's SLSA",
    "statement (its certificate is not read).",
    "",
  ];
}

/** Ecosystems with sampled packages in this layer. */
function presentIn(agg: Aggregate): EcosystemId[] {
  return ECOSYSTEMS.filter((e) => agg.coverage.some((c) => c.ecosystem === e));
}

/** How often each withdrawal mechanism was used in the sample. */
export function withdrawalsMarkdown(agg: Aggregate): string {
  const ecosystems = presentIn(agg);
  const cells = agg.withdrawals ?? [];
  const rows = ecosystems.flatMap((e) => {
    const mine = cells.filter((c) => c.ecosystem === e);
    if (!mine.length) return [`| **${ECOSYSTEM_LABEL[e]}** | – | – | – | ${WITHDRAWAL_BLIND[e] ?? "no withdrawal data"} |`];
    return mine.map((c) => {
      const share = c.packages ? `${pctText(c.packagesWithdrawing / c.packages)} (${c.packagesWithdrawing}/${c.packages})` : "–";
      const versions = c.versionsInWindow ? `${pctSmall(c.withdrawnVersions / c.versionsInWindow)} (${c.withdrawnVersions}/${c.versionsInWindow})` : `${c.withdrawnVersions}`;
      return `| **${ECOSYSTEM_LABEL[e]}** | ${WITHDRAWAL_LABEL[c.kind]} | ${share} | ${versions} | |`;
    });
  });
  const since = (agg.withdrawalWindowStart ?? agg.asOf).slice(0, 10);
  return [
    `### Withdrawn versions since ${since} (snapshot ${agg.snapshotId})`,
    "",
    "| Platform | Mechanism | Packages withdrawing ≥ 1 version | Withdrawn versions | Why no data |",
    "|---|---|---:|---:|---|",
    ...rows,
    "",
    "Counted over versions published in the window; Go's retractions are undated and counted over each module's",
    "history. Per-package rows, with the version numbers, are in `withdrawals.csv`.",
    "",
  ].join("\n");
}

/**
 * Known advisories: exposure of the latest releases, then and now for the first quarter's
 * releases, malware reports with their timing, and which databases list what, how late.
 */
export function advisoriesMarkdown(agg: Aggregate, withNotes: boolean): string {
  const adv = agg.advisories;
  const first = agg.quarters[0];
  const days = (d: number | null) => (d == null ? "–" : d < 1 ? `${Math.round(d * 24)} h` : `${Math.round(d)}`);
  const lines = [
    `### Known advisories (OSV, queried ${adv.queriedFrom?.slice(0, 10) ?? "–"}; snapshot ${agg.snapshotId})`,
    "",
    `| Platform | Latest release: with a known vulnerability | Vulnerabilities | Malware reports | Release installed at the end of ${first ?? "the first quarter"}: known then → now |`,
    "|---|---:|---:|---:|---:|",
    ...adv.exposure.map((c) => {
      const q = adv.series.find((p) => p.quarter === first && p.ecosystem === c.ecosystem);
      const then = q ? `${pctText(q.knownThen / q.n)} → ${pctText(q.knownNow / q.n)} (n=${q.n})` : "–";
      return `| **${ECOSYSTEM_LABEL[c.ecosystem]}** | ${c.checked ? `${pctText(c.affected / c.checked)} (${c.affected}/${c.checked})` : "–"} | ${c.vulnerabilities} | ${c.malicious} | ${then} |`;
    }),
    "",
    "A vulnerability listed by several databases (GHSA, PYSEC, RUSTSEC, GO, …) counts once, and counts as known from",
    "its first publication in any of them. The last column is about a different, older release of each package: the one",
    `a default install chose at the end of ${first ?? "the first quarter"}, with the share that had a published advisory by then, and by the snapshot.`,
    "A low share for the latest release beside a high one for the older release means the vulnerabilities were found later",
    "and fixed in newer releases.",
    "",
  ];

  const mal = adv.malicious;
  lines.push("#### Malware reports", "");
  if (mal.length === 0) lines.push("No sampled or withdrawn release carries a malware report.", "");
  else {
    lines.push(
      "| Platform | Package | Version | Report | Released | Reported | Hours | Withdrawn |",
      "|---|---|---|---|---|---|---:|---|",
      ...mal.map((m) => `| ${ECOSYSTEM_LABEL[m.ecosystem]} | ${m.package} | ${m.version} | ${m.ids.join(", ")} | ${m.releasedAt ?? "–"} | ${m.reportedAt ?? "–"} | ${m.hours == null ? "–" : m.hours.toFixed(1)} | ${m.withdrawn.join(", ") || "no"} |`),
      "",
    );
  }
  if (adv.withdrawn.length) {
    lines.push(
      "Withdrawn versions with a malware report:",
      "",
      "| Platform | Mechanism | Withdrawn versions | With a malware report |",
      "|---|---|---:|---:|",
      ...adv.withdrawn.map((w) => `| ${ECOSYSTEM_LABEL[w.ecosystem]} | ${WITHDRAWAL_LABEL[w.kind]} | ${w.withdrawn} | ${w.malicious} |`),
      "",
    );
  }

  lines.push(
    "#### Which databases list them, and how late",
    "",
    "| Platform | Database | Vulnerabilities listed | Published first | Median days behind the first |",
    "|---|---|---:|---:|---:|",
    ...adv.databases.map((d) => `| ${ECOSYSTEM_LABEL[d.ecosystem]} | ${d.database} | ${d.vulnerabilities} | ${d.first} | ${days(d.medianLagDays)} |`),
    "",
    "Over the vulnerabilities affecting any sampled or withdrawn version. A database whose record carries the earliest",
    "`published` time counts as first (ties count for each); the median is over the vulnerabilities it listed later.",
    "",
  );
  if (!withNotes) return lines.join("\n");

  lines.push("#### Method and sources", "");
  for (const n of ADVISORY_NOTES) lines.push(`- **${n.label}**: ${n.note} ${citeLinks(n.sources, outDir(agg.snapshotId, agg.layer))}`);
  lines.push("");
  return lines.join("\n");
}

/** One row per version and matched OSV record, with the vulnerability (alias group) it belongs to. */
function advisoriesCsv(db: Db, snapshotId: string, members: Set<string>): string {
  const records = db.select().from(advisories).where(eq(advisories.snapshotId, snapshotId)).all();
  const byId = new Map(records.map((r) => [r.advisoryId, r]));
  const group = aliasGroups(records.map((r) => ({ id: r.advisoryId, aliases: r.aliases, published: r.published, withdrawn: r.withdrawn })));
  const firstOf = new Map<string, string>();
  for (const r of records) {
    const g = group.get(r.advisoryId);
    if (g && r.published && (!firstOf.has(g) || r.published < firstOf.get(g)!)) firstOf.set(g, r.published);
  }
  const versions = new Map(
    db.select().from(packageVersions).where(eq(packageVersions.snapshotId, snapshotId)).all().map((v) => [`${v.ecosystem}/${v.packageName}@${v.version}`, v]),
  );
  const withdrawn = new Map<string, string[]>();
  for (const w of db.select().from(packageWithdrawals).where(eq(packageWithdrawals.snapshotId, snapshotId)).all()) {
    for (const v of w.withdrawnVersions ? w.withdrawnVersions.split(",") : []) {
      const key = `${w.ecosystem}/${w.packageName}@${v}`;
      withdrawn.set(key, [...(withdrawn.get(key) ?? []), w.kind]);
    }
  }
  const rows = db
    .select()
    .from(advisoryMatches)
    .where(eq(advisoryMatches.snapshotId, snapshotId))
    .orderBy(asc(advisoryMatches.ecosystem), asc(advisoryMatches.packageName), asc(advisoryMatches.version), asc(advisoryMatches.advisoryId))
    .all()
    .filter((m) => members.has(`${m.ecosystem}/${m.packageName}`));
  return csv(
    [
      "ecosystem", "package", "version", "purl", "is_latest", "quarter_anchor", "withdrawn_as", "released_at", "advisory_id", "database",
      "vulnerability", "malicious", "published", "vulnerability_first_published", "record_withdrawn", "aliases", "response_url", "response_sha256",
    ],
    rows.map((m) => {
      const key = `${m.ecosystem}/${m.packageName}@${m.version}`;
      const v = versions.get(key);
      const r = byId.get(m.advisoryId)!;
      const g = group.get(m.advisoryId) ?? null;
      return [
        m.ecosystem, m.packageName, m.version, v?.purl ?? purlOf(m.ecosystem as EcosystemId, m.packageName, m.version), v?.isLatest ?? false, v?.quarterAnchor ?? null,
        (withdrawn.get(key) ?? []).join(" ") || null, m.releasedAt, m.advisoryId, databaseOf(m.advisoryId),
        g, r.malicious, r.published, g ? firstOf.get(g) ?? null : null, r.withdrawn, r.aliases.join(" "), r.response.url, r.response.sha256,
      ];
    }),
  );
}

function withdrawalsCsv(db: Db, snapshotId: string, members: Set<string>): string {
  const rows = db
    .select()
    .from(packageWithdrawals)
    .where(eq(packageWithdrawals.snapshotId, snapshotId))
    .orderBy(asc(packageWithdrawals.ecosystem), asc(packageWithdrawals.packageName), asc(packageWithdrawals.kind))
    .all()
    .filter((r) => members.has(`${r.ecosystem}/${r.packageName}`));
  return csv(
    ["ecosystem", "package", "kind", "versions_in_window", "withdrawn_count", "withdrawn_versions"],
    rows.map((r) => [r.ecosystem, r.packageName, r.kind, r.versionsInWindow, r.withdrawnCount, r.withdrawnVersions]),
  );
}

function policiesCsv(): string {
  return csv(
    ["ecosystem", "property", "group", "value", "since", "note", "sources"],
    POLICIES.map((b) => [b.ecosystem, b.property, POLICY_PROPERTIES.find((p) => p.id === b.property)!.group, b.value, b.since ?? null, b.note, citeUrls(b.sources)]),
  );
}

function baselineCsv(): string {
  return csv(
    ["ecosystem", "property", "value", "since", "note", "sources"],
    BASELINE.map((b) => [b.ecosystem, b.property, b.value, b.since ?? null, b.note, citeUrls(b.sources)]),
  );
}

const inMatrix = (signal: string) => (MATRIX_SIGNALS as readonly string[]).includes(signal);

function matrixCsv(agg: Aggregate): string {
  return csv(
    ["ecosystem", "signal", "availability", "mandatory", "n", "true", "false", "unknown", "pct", "pct_lo", "pct_hi", "pct_known"],
    agg.matrix.filter((c) => inMatrix(c.signal)).map((c) => [c.ecosystem, c.signal, c.availability, c.mandatory, c.n, c.t, c.f, c.u, c.pct, c.lo, c.hi, c.pctKnown]),
  );
}

function seriesCsv(agg: Aggregate): string {
  return csv(
    ["quarter", "ecosystem", "signal", "n", "true", "false", "unknown", "pct", "pct_lo", "pct_hi", "pct_known"],
    agg.series.filter((p) => inMatrix(p.signal)).map((p) => [p.quarter, p.ecosystem, p.signal, p.n, p.t, p.f, p.u, p.pct, p.lo, p.hi, p.pctKnown]),
  );
}

/** The layer's packages whose latest release is a trust downgrade (src/extract/trust.ts). */
function trustDowngradesCsv(db: Db, snapshotId: string, members: Set<string>): string {
  const rows = db
    .select()
    .from(packages)
    .where(eq(packages.snapshotId, snapshotId))
    .orderBy(asc(packages.ecosystem), asc(packages.packageName))
    .all()
    .filter((p) => members.has(`${p.ecosystem}/${p.packageName}`) && p.trustLatest && isDowngrade({ latest: p.trustLatest as TrustLevel, prior: p.trustPrior as TrustLevel }));
  return csv(
    ["ecosystem", "package", "latest_version", "latest_publish_date", "latest_evidence", "earlier_evidence", "earlier_version"],
    rows.map((p) => [p.ecosystem, p.packageName, p.latestVersion, p.latestPublishDate, p.trustLatest, p.trustPrior, p.trustPriorVersion]),
  );
}

/** Every stored release of the layer with its signed claim level and what the claim names, each part apart. */
function claimsCsv(db: Db, snapshotId: string, members: Set<string>): string {
  const versions = db
    .select()
    .from(packageVersions)
    .where(eq(packageVersions.snapshotId, snapshotId))
    .orderBy(asc(packageVersions.ecosystem), asc(packageVersions.packageName), asc(packageVersions.publishedAt))
    .all()
    .filter((v) => members.has(`${v.ecosystem}/${v.packageName}`));
  const stored = new Map<string, Partial<Record<SignalId, StoredValue>>>();
  for (const r of db.select().from(versionSignals).where(eq(versionSignals.snapshotId, snapshotId)).all()) {
    const key = `${r.ecosystem}/${r.packageName}@${r.version}`;
    stored.set(key, { ...stored.get(key), [r.signalId]: { value: r.value as SignalValue, evidence: r.evidence } });
  }
  return csv(
    ["ecosystem", "package", "version", "published_at", "is_latest", "quarter_anchor", "claim_level", "claim_read", "repository", "commit", "workflow"],
    versions.flatMap((v) => {
      const claim = { read: v.claimRead, repository: v.claimRepository, commit: v.claimCommit, workflow: v.claimWorkflow };
      const level = claimLevel(v.ecosystem as EcosystemId, stored.get(`${v.ecosystem}/${v.packageName}@${v.version}`) ?? {}, claim);
      return level == null ? [] : [[v.ecosystem, v.packageName, v.version, v.publishedAt, v.isLatest, v.quarterAnchor, level, v.claimRead, v.claimRepository, v.claimCommit, v.claimWorkflow]];
    }),
  );
}

/** The layer's packages, with `in_layers` naming every sample that drew each one (the overlap). */
function packagesCsv(db: Db, snapshotId: string, layer: SampleLayer): string {
  const all = db.select().from(sampleMembers).where(eq(sampleMembers.snapshotId, snapshotId)).all();
  const layersOf = new Map<string, string[]>();
  for (const m of all) layersOf.set(`${m.ecosystem}/${m.packageName}`, [...(layersOf.get(`${m.ecosystem}/${m.packageName}`) ?? []), m.layer]);
  const rows = db
    .select()
    .from(sampleMembers)
    .innerJoin(
      packages,
      and(eq(packages.snapshotId, sampleMembers.snapshotId), eq(packages.ecosystem, sampleMembers.ecosystem), eq(packages.packageName, sampleMembers.packageName)),
    )
    .where(and(eq(sampleMembers.snapshotId, snapshotId), eq(sampleMembers.layer, layer)))
    .orderBy(asc(sampleMembers.ecosystem), asc(sampleMembers.rank))
    .all()
    .map(({ sample_members: m, packages: p }) => ({ ...p, ...m }));
  return csv(
    [
      "ecosystem", "package", "rank", "rank_frame", "download_count", "dependent_count", "in_layers", "latest_version",
      "latest_publish_date", "maintainer_count", "maintainer_count_source", "repository_url", "fetch_error", "extract_error", "not_package",
      "trust_latest", "trust_earlier", "trust_earlier_version", "token_lockout", "osv_queried_at",
    ],
    rows.map((r) => [
      r.ecosystem, r.packageName, r.rank, r.rankFrame, r.downloadCount, r.dependentCount, (layersOf.get(`${r.ecosystem}/${r.packageName}`) ?? []).sort().join(" "), r.latestVersion,
      r.latestPublishDate, r.maintainerCount, r.maintainerCountSource, r.repositoryUrl, r.fetchError, r.extractError, r.notPackage,
      r.trustLatest, r.trustPrior, r.trustPriorVersion, r.tokenLockout, r.osvQueriedAt,
    ]),
  );
}

function signalsCsv(db: Db, snapshotId: string, members: Set<string>): string {
  const rows = db
    .select({
      ecosystem: versionSignals.ecosystem,
      packageName: versionSignals.packageName,
      version: versionSignals.version,
      publishedAt: packageVersions.publishedAt,
      isLatest: packageVersions.isLatest,
      quarterAnchor: packageVersions.quarterAnchor,
      signal: versionSignals.signalId,
      value: versionSignals.value,
      evidence: versionSignals.evidence,
      source: versionSignals.signalSource,
      responses: versionSignals.responses,
    })
    .from(versionSignals)
    .innerJoin(
      packageVersions,
      and(
        eq(versionSignals.snapshotId, packageVersions.snapshotId),
        eq(versionSignals.ecosystem, packageVersions.ecosystem),
        eq(versionSignals.packageName, packageVersions.packageName),
        eq(versionSignals.version, packageVersions.version),
      ),
    )
    .where(eq(versionSignals.snapshotId, snapshotId))
    .orderBy(asc(versionSignals.ecosystem), asc(versionSignals.packageName), asc(packageVersions.publishedAt))
    .all()
    .filter((r) => members.has(`${r.ecosystem}/${r.packageName}`));
  return csv(
    // A value can rest on several responses (Maven's `.asc` and `.sigstore.json`); they are space-separated, in the same order.
    ["ecosystem", "package", "version", "published_at", "is_latest", "quarter_anchor", "signal", "value", "evidence", "signal_source", "response_urls", "response_sha256s"],
    rows.map((r) => [
      r.ecosystem, r.packageName, r.version, r.publishedAt, r.isLatest, r.quarterAnchor, r.signal, r.value, r.evidence, r.source,
      r.responses.map((x) => x.url).join(" "),
      r.responses.map((x) => x.sha256).join(" "),
    ]),
  );
}

/** RFC 4180 CSV. Non-integers keep four decimals; booleans stay `true`/`false`. */
export function csv(header: string[], rows: unknown[][]): string {
  return stringify([header, ...rows], {
    cast: {
      number: (v) => (Number.isInteger(v) ? String(v) : v.toFixed(4)),
      boolean: (v) => String(v),
    },
  });
}
