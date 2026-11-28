/**
 * The threat coverage matrix (src/facts/coverage.ts) as the results site's page and a CSV: per
 * ecosystem and attacker entry point, the mechanisms that count and those that do not, their levels,
 * who has to act, the measured adoption of per-package mechanisms in both samples, and the curated
 * sources behind each cell.
 */

import { ECOSYSTEMS, type ReportSignalId } from "../types.ts";
import type { Aggregate } from "../stages/aggregate.ts";
import { citeLinks, citeUrls } from "../sources/index.ts";
import {
  COVERAGE,
  THREATS,
  cellActors,
  cellLevel,
  cellSources,
  cellUncertain,
  coverageOf,
  levelText,
  resolveFact,
  type CoverageCell,
  type Excluded,
  type Mechanism,
} from "../facts/coverage.ts";
import { measuredCell, shareText } from "./charts.ts";
import { ECOSYSTEM_LABEL, SIGNAL_LABEL } from "./labels.ts";
import type { MeasuredId } from "../facts/coverage.ts";

const measuredLabel = (m: MeasuredId) => (m === "token_lockout" ? "Token lockout" : SIGNAL_LABEL[m]);

type Csv = (header: string[], rows: unknown[][]) => string;

const present = (agg: Aggregate) => ECOSYSTEMS.filter((e) => agg.coverage.some((c) => c.ecosystem === e));

const shares = (signal: MeasuredId, c: CoverageCell, top: Aggregate, random: Aggregate | null) =>
  `top ${shareText(top, c.ecosystem, signal)}${random ? `, random ${shareText(random, c.ecosystem, signal)}` : ""}`;

/** "disallow tokens (opt-in, maintainer)", "per-gem MFA (opt-in, maintainer; top 24%, random 31%; uncertain)". */
function mechanismText(m: Mechanism, c: CoverageCell, top: Aggregate, random: Aggregate | null): string {
  const level = m.level === "opt-in" ? `opt-in, ${m.actors.join(" + ")}` : levelText(m.level);
  const share = m.measured ? `; ${shares(m.measured, c, top, random)}` : "";
  return `${m.short} (${level}${share}${m.uncertain ? "; uncertain" : ""})`;
}

function cellText(c: CoverageCell, top: Aggregate, random: Aggregate | null): string {
  const level = levelText(cellLevel(c), cellActors(c));
  const flags = [c.unsourced ? "unsourced" : null, cellUncertain(c) ? "uncertain" : null].filter(Boolean).join(", ");
  const mechanisms = c.mechanisms.map((m) => mechanismText(m, c, top, random)).join("; ");
  return `**${level}**${flags ? ` · ${flags}` : ""}${mechanisms ? `<br>${mechanisms}` : ""}`;
}

function excludedText(x: Excluded, c: CoverageCell, top: Aggregate, random: Aggregate | null): string {
  return `${x.name}: ${x.why}${x.measured ? ` (${measuredLabel(x.measured)}: ${shares(x.measured, c, top, random)})` : ""}`;
}

export function coverageMarkdown(top: Aggregate, random: Aggregate | null, linkFrom: string): string {
  const ecosystems = present(top);
  const unsourced = COVERAGE.filter((c) => c.unsourced && ecosystems.includes(c.ecosystem));
  const lines = [
    `# Threat coverage — snapshot ${top.snapshotId}`,
    "",
    "Which mechanisms address each attacker entry point of the paper's Figure 1, per ecosystem, and how far. A mechanism",
    "counts only if it **prevents** the attack, or lets a client **reject the release before it is installed**. Detection",
    "after the fact does not count: provenance used to investigate afterwards, monitoring, scanning that does not block the",
    "upload, advisories. Mechanisms that exist but do not count are listed under each entry point with the reason.",
    "",
    "- **enforced**: on by default or mandatory, and checked by the default client or the registry.",
    "- **partial (registry)**: always on, but covers only part of the entry point.",
    "- **opt-in (who)**: offered, but the maintainer or the consumer has to enable or verify it.",
    "- **none**: no mechanism. **n/a**: the entry point does not exist in this ecosystem.",
    "- *uncertain*: the sources do not settle whether a mechanism prevents the attack. *unsourced*: no curated source backs the cell.",
    "",
    "A cell takes the strongest level among the mechanisms that count (enforced > partial > opt-in), and an opt-in cell",
    `names everyone who can act. Per-package mechanisms carry their measured adoption: the share of latest releases that have`,
    `it, top${random ? " and random" : ""} sample. Every mechanism rests on a curated fact of the [baseline](baseline.md),`,
    "[governance](policies.md) or [Sigstore](sigstore.md) tables or the cited registry policy facts, and its sources are listed below.",
    "",
    "![Threat coverage](charts/coverage.svg)",
    "",
    `| | ${THREATS.map((t) => `(${t.id}) ${t.label}`).join(" | ")} |`,
    `|---|${THREATS.map(() => "---").join("|")}|`,
    ...ecosystems.map((e) => `| **${ECOSYSTEM_LABEL[e]}** | ${THREATS.map((t) => cellText(coverageOf(e, t.id), top, random)).join(" | ")} |`),
    "",
  ];

  if (unsourced.length) {
    lines.push("## Unsourced cells", "");
    const reasons = new Map<string, CoverageCell[]>();
    for (const c of unsourced) reasons.set(c.unsourced!, [...(reasons.get(c.unsourced!) ?? []), c]);
    for (const [reason, cells] of reasons) {
      const where = [...new Set(cells.map((c) => c.threat))].map((t) => `(${t}) ${cells.filter((c) => c.threat === t).map((c) => ECOSYSTEM_LABEL[c.ecosystem]).join(", ")}`).join("; ");
      lines.push(`- ${where}: ${reason}`);
    }
    lines.push("");
  }

  lines.push("## Mechanisms and sources", "");
  for (const t of THREATS) {
    lines.push(`### (${t.id}) ${t.label}`, "");
    if ("scope" in t) lines.push(t.scope, "");
    for (const e of ecosystems) {
      const c = coverageOf(e, t.id);
      const level = levelText(cellLevel(c), cellActors(c));
      const refs = [...c.mechanisms.flatMap((m) => m.restsOn), ...(c.excluded ?? []).flatMap((x) => x.restsOn), ...(c.basis ?? [])];
      const facts = [...new Set(refs.map((r) => resolveFact(e, r).label))];
      lines.push(`- **${ECOSYSTEM_LABEL[e]}: ${level}**${c.note ? `. ${c.note}` : ""}${c.unsourced ? ` *Unsourced:* ${c.unsourced}` : ""}${c.uncertain ? ` *Uncertain:* ${c.uncertain}` : ""}`);
      for (const m of c.mechanisms) {
        const share = m.measured ? ` Measured (${measuredLabel(m.measured)}, ${m.measured === "token_lockout" ? "current setting" : "latest release"}): ${shares(m.measured, c, top, random)}.` : "";
        lines.push(`  - ${m.name} (${levelText(m.level, m.actors)}): ${m.note}${share}${m.uncertain ? ` *Uncertain:* ${m.uncertain}` : ""}`);
      }
      for (const x of c.excluded ?? []) lines.push(`  - *Does not count:* ${excludedText(x, c, top, random)}.`);
      const sources = cellSources(c);
      if (sources.length) lines.push(`  - Rests on: ${facts.join("; ")}. ${citeLinks(sources, linkFrom)}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** One row per mechanism, counted or not (`counts`); a cell without any has one row with an empty mechanism. */
export function coverageCsv(top: Aggregate, random: Aggregate | null, csv: Csv): string {
  const ecosystems = present(top);
  const matrixCell = (agg: Aggregate | null, c: CoverageCell, signal: MeasuredId | undefined) => (signal ? measuredCell(agg, c.ecosystem, signal) : null);
  return csv(
    [
      "ecosystem", "threat", "threat_label", "cell_level", "cell_actors", "cell_uncertain", "cell_uncertain_reason", "cell_unsourced", "mechanism", "counts", "mechanism_level", "mechanism_actors",
      "note", "uncertain", "signal", "top_n", "top_true", "top_pct", "random_n", "random_true", "random_pct", "unsourced", "rests_on", "sources",
    ],
    COVERAGE.filter((c) => ecosystems.includes(c.ecosystem))
      .sort((a, b) => ECOSYSTEMS.indexOf(a.ecosystem) - ECOSYSTEMS.indexOf(b.ecosystem) || a.threat.localeCompare(b.threat))
      .flatMap((c) => {
        const t = THREATS.find((x) => x.id === c.threat)!;
        const rows: Array<{ name: string | null; counts: boolean | null; level: string | null; actors: string | null; note: string | null; uncertain: string | null; signal?: MeasuredId | undefined; refs: typeof c.basis }> = [
          ...c.mechanisms.map((m) => ({ name: m.name, counts: true, level: m.level, actors: m.actors.join(" ") || null, note: m.note, uncertain: m.uncertain ?? null, signal: m.measured, refs: m.restsOn })),
          ...(c.excluded ?? []).map((x) => ({ name: x.name, counts: false, level: null, actors: null, note: x.why, uncertain: null, signal: x.measured, refs: x.restsOn })),
        ];
        if (rows.length === 0) rows.push({ name: null, counts: null, level: null, actors: null, note: c.note ?? null, uncertain: null, refs: c.basis ?? [] });
        return rows.map((r) => {
          const [tc, rc] = [matrixCell(top, c, r.signal), matrixCell(random, c, r.signal)];
          const refs = r.refs ?? [];
          return [
            c.ecosystem, c.threat, t.label, cellLevel(c), cellActors(c).join(" "), cellUncertain(c), [c.uncertain, ...c.mechanisms.map((m) => m.uncertain)].filter(Boolean).join(" ") || null, Boolean(c.unsourced), r.name, r.counts, r.level, r.actors,
            r.note, r.uncertain, r.signal ?? null, tc?.n ?? null, tc?.t ?? null, tc?.pct ?? null, rc?.n ?? null, rc?.t ?? null, rc?.pct ?? null,
            c.unsourced ?? null, refs.map((ref) => resolveFact(c.ecosystem, ref).label).join("; ") || null, citeUrls(r.name ? refs.flatMap((ref) => resolveFact(c.ecosystem, ref).sources) : cellSources(c)),
          ];
        });
      }),
  );
}
