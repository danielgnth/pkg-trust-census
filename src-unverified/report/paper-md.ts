/**
 * `paper.md`: the census results as Markdown tables, one function per section, all rendered from
 * `aggregate.json`. Every number also appears in the verified `paper/*.csv` tables.
 */

import {
  LAUNCH_MECHANISMS,
  MATRIX_SIGNALS,
  RELEASE_SIGNALS,
  type ClaimTally,
  type DrawRecord,
  type EcosystemId,
  type EligibleCell,
  type LayerAggregate,
  type MatrixSignalId,
  type SnapshotAggregate,
  type TrustDowngradeCell,
  type TrustLevel,
} from "../../src/types.ts";
import type { Ecosystems } from "../shared.ts";
import { intervalText, LAUNCH_LABEL, pctText, rule, shareText, SIGNAL_LABEL, TRUST_LEVEL_LABEL, wilson } from "./format.ts";

/** What every section reads: the layers drawn (top first) and the ecosystems of any layer. */
interface Paper {
  eco: Ecosystems;
  snap: SnapshotAggregate;
  top: LayerAggregate;
  aggs: LayerAggregate[];
  ecosystems: EcosystemId[];
  label: (e: EcosystemId) => string;
  /** One cell per layer, `|`-joined. */
  both: (f: (a: LayerAggregate) => string) => string;
  /** One column header per layer. */
  head: (label: string) => string;
}

export function renderPaperMarkdown(
  eco: Ecosystems,
  snap: SnapshotAggregate,
  top: LayerAggregate,
  random: LayerAggregate | null,
  draws: readonly DrawRecord[],
): string {
  const aggs = [top, random].filter((a): a is LayerAggregate => a !== null);
  const p: Paper = {
    eco,
    snap,
    top,
    aggs,
    // Every layer's ecosystems: one that failed in `top` but was drawn in `random` still gets a row.
    ecosystems: eco.among(aggs.flatMap((a) => a.coverage.map((c) => c.ecosystem))),
    label: (e) => eco.label(e),
    both: (f) => aggs.map(f).join(" | "),
    head: (label) => aggs.map((a) => `${label} (${a.layer})`).join(" | "),
  };
  return [
        ...intro(p),
        ...adoption(p),
        ...claimLadder(p),
        ...claimContents(p),
        ...downgrades(p),
        ...eligible(p),
        ...activity(p),
        ...trends(p),
        ...additionalSignals(p),
        "",
        ...(random ? sampleAccounting(p, draws) : []),
      ].join("\n");
    }

    function intro({ snap }: Paper): string[] {
      return [
      `# Census Results — snapshot ${snap.snapshotId}`,
      "",
      `Snapshot start \`${snap.asOf}\`. Every \`SignalPoint\` is inferred from scraped registry responses, validated against [endpoints.schema.json](endpoints.schema.json), and traceable to exact response SHA-256 digests and field paths in \`signals.jsonl.gz\` / [signals_latest.csv](signals_latest.csv). Section 4 (\`eligible.csv\`) filters those scraped signals by each mechanism's GA launch date (\`RegistryPlugin.launches\`). LaTeX \`pgfplots\` tables are in [\`paper/\`](paper/).`,
      "",
      "Brackets denote 95% Wilson intervals; `≥` marks an inferred lower bound (where `unknown` counts against adoption).",
      "",
  ];
}

const matrixShare = (a: LayerAggregate, e: EcosystemId, signal: string) => {
  const c = a.matrix.find((m) => m.ecosystem === e && m.signal === signal);
  if (!c || c.availability === "no_mechanism") return "no mechanism";
  if (c.availability === "not_exposed") return "not exposed";
  if (c.availability === "not_applicable") return "n/a";
  return shareText(c, c.availability === "inferred");
};

/** 1–2: trusted publishing, signed, and source-named shares of the latest release. */
function adoption({ eco, aggs, ecosystems, label, both, head }: Paper): string[] {
  const tpText = (a: LayerAggregate, e: EcosystemId) =>
    eco.meta(e).hasUpload ? matrixShare(a, e, "trusted_publishing") : "n/a (forge account publishes)";
  return [
    "## 1–2. Trusted publishing and signed claim strength (latest release)",
    "",
    `| Platform | ${head("Trusted publishing")} | ${head("Signed")} | ${head("Source named")} |`,
    rule(aggs.length * 3),
    ...ecosystems.map(
      (e) =>
        `| **${label(e)}** | ${both((a) => tpText(a, e))} | ${both((a) => matrixShare(a, e, "signed"))} | ${both((a) => matrixShare(a, e, "source_named"))} |`,
    ),
    "",
  ];
}

const ladderText = (c: ClaimTally | undefined) => {
  if (!c) return "–";
  const n = c.none + c.signed + c.sourceNamed + c.unknown;
  const p = (k: number) => (n ? `${Math.round((k / n) * 100)}%` : "–");
  return `${p(c.none)} · ${p(c.signed)} · ${p(c.sourceNamed)} · ${p(c.unknown)} (n=${n})`;
};

/** The signed-claim ladder of latest releases: none · signed · source named · unknown. */
function claimLadder({ aggs, ecosystems, label }: Paper): string[] {
  const signing = ecosystems.filter((e) => aggs.some((a) => a.claims.some((c) => c.ecosystem === e)));
  return [
    "### Signed-claim ladder (latest release)",
    "",
    `| Platform | ${aggs.map((a) => `none · signed · source named · unknown (${a.layer})`).join(" | ")} |`,
    rule(aggs.length),
    ...signing.map(
      (e) => `| **${label(e)}** | ${aggs.map((a) => ladderText(a.claims.find((x) => x.ecosystem === e))).join(" | ")} |`,
    ),
    "",
  ];
}

function claimContents({ aggs, label }: Paper): string[] {
  return [
    "### What readable signed claims name",
    "",
    "| Platform | Sample | Releases | Claims | Unread | Repo + commit | Repo, no commit | Commit, no repo | Neither | Commit, no workflow | Signed, no source (any signature) |",
    "|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...aggs.flatMap((a) =>
      a.claimSplit.map(
        (s) =>
          `| ${label(s.ecosystem)} | ${a.layer} | ${s.scope === "latest" ? "latest" : "latest + anchors"} | ${s.claims} | ${s.unread} | ${s.repositoryAndCommit} | ${s.repositoryNoCommit} | ${s.commitNoRepository} | ${s.noSource} | ${s.commitNoWorkflow} | ${s.signedNoSource} |`,
      ),
    ),
    "",
  ];
}

const downgradeText = (d: TrustDowngradeCell | undefined) =>
  d ? `${d.scope === "stored releases" ? "≥ " : ""}${shareText(d)}` : "–";

const transitionsText = (d: TrustDowngradeCell | undefined) =>
  d && Object.keys(d.transitions).length
    ? Object.entries(d.transitions)
        .map(([k, n]) => `${k.replace(/[a-z_]+/g, (l) => TRUST_LEVEL_LABEL[l as TrustLevel] ?? l)}: ${n}`)
        .join("; ")
    : "–";

/** 3: latest releases with weaker trust evidence than an earlier one, with the transitions seen. */
function downgrades({ eco, aggs, ecosystems, label, head }: Paper): string[] {
  const dashes = aggs.map(() => "–").join(" | ");
  return [
    "## 3. Trust downgrades",
    "",
    `| Platform | History | ${head("Downgrades")} | ${aggs.map((a) => `Had earlier evidence (${a.layer})`).join(" | ")} | ${aggs.map((a) => `Transitions (${a.layer})`).join(" | ")} |`,
    rule(1 + aggs.length * 3),
    ...ecosystems.map((e) => {
      const h = eco.meta(e).trustHistory;
      if (h.scope === null) return `| **${label(e)}** | left out: ${h.why} | ${dashes} | ${dashes} | ${dashes} |`;
      const ds = aggs.map((a) => a.trustDowngrades.find((d) => d.ecosystem === e));
      return `| **${label(e)}** | ${h.scope} | ${ds.map(downgradeText).join(" | ")} | ${ds.map((d) => d?.withPriorEvidence ?? "–").join(" | ")} | ${ds.map(transitionsText).join(" | ")} |`;
    }),
    "",
  ];
}

const eligibleText = (c: EligibleCell | undefined, which: "all" | "eligible") =>
  c ? shareText(c[which], c.lowerBound) : "–";

/** 4: each mechanism's adoption among all latest releases and those since its launch. */
function eligible({ aggs, ecosystems, label, head }: Paper): string[] {
  // Every (ecosystem, mechanism) cell of any layer, in ecosystem then mechanism order.
  const cells = ecosystems.flatMap((e) =>
    LAUNCH_MECHANISMS.flatMap((m) => {
      const c = aggs.map((a) => a.eligible.find((x) => x.ecosystem === e && x.mechanism === m)).find(Boolean);
      return c ? [c] : [];
    }),
  );
  return [
    "## 4. Eligible-release denominators",
    "",
    `| Platform | Mechanism | Launch | ${head("All")} | ${head("Eligible")} |`,
    rule(2 + aggs.length * 2),
    ...cells.map((c) => {
      const cs = aggs.map((a) =>
        a.eligible.find((x) => x.ecosystem === c.ecosystem && x.mechanism === c.mechanism),
      );
      return `| **${label(c.ecosystem)}** | ${LAUNCH_LABEL[c.mechanism]} | ${c.launch ?? "always (mandatory)"}${c.note ? ` — ${c.note}` : ""} | ${cs.map((x) => eligibleText(x, "all")).join(" | ")} | ${cs.map((x) => eligibleText(x, "eligible")).join(" | ")} |`;
    }),
    "",
  ];
}

function activity({ aggs, ecosystems, label, head }: Paper): string[] {
  return [
    "## 5. Activity context",
    "",
    `| Platform | ${head("No release in 36 months")} |`,
    rule(aggs.length),
    ...ecosystems.map(
      (e) =>
        `| **${label(e)}** | ${aggs
          .map((a) => {
            const cell = a.activity.find((x) => x.ecosystem === e);
            return cell && cell.n > 0
              ? `${shareText(cell)}${cell.u ? `, ${cell.u} undated` : ""}`
              : "–";
          })
          .join(" | ")} |`,
    ),
    "",
  ];
}

/** 6: first quarter's anchors vs the latest release, per ecosystem with the mechanism. */
function trends({ eco, aggs, ecosystems, label }: Paper): string[] {
  const trendText = (a: LayerAggregate, e: EcosystemId, s: MatrixSignalId) => {
    const first = a.series.find((p) => p.quarter === a.quarters[0] && p.ecosystem === e && p.signal === s);
    const latest = a.matrix.find((m) => m.ecosystem === e && m.signal === s);
    const bound = latest?.availability === "inferred" ? "≥ " : "";
    return `${first ? `${bound}${pctText(first.pct)} (n=${first.n})` : "–"} → ${latest ? `${bound}${pctText(latest.pct)} (n=${latest.n})` : "–"}`;
  };
  return [
    "## 6. Adoption over time",
    "",
    `| Platform | Signal | ${aggs.map((a) => `${a.quarters[0]} → latest (${a.layer})`).join(" | ")} |`,
    rule(1 + aggs.length),
    ...MATRIX_SIGNALS.flatMap((s) =>
      ecosystems
        .filter((e) => {
          const av = eco.meta(e).signals[s].availability;
          return av !== "no_mechanism" && av !== "not_applicable";
        })
        .map((e) => `| **${label(e)}** | ${SIGNAL_LABEL[s]} | ${aggs.map((a) => trendText(a, e, s)).join(" | ")} |`),
    ),
    "",
  ];
}

/**
 * 7: every non-matrix release signal an ecosystem actually exposes (observable or inferred),
 * plus package-level token lockout.
 */
function additionalSignals({ eco, aggs, ecosystems }: Paper): string[] {
  const exposed = (av: string) => av === "observable" || av === "inferred";
  const extra = RELEASE_SIGNALS.filter((s) => !(MATRIX_SIGNALS as readonly string[]).includes(s));
  const rows: string[] = [];
  for (const e of ecosystems) {
    const meta = eco.meta(e);
    for (const s of extra) {
      const sm = meta.signals[s];
      if (!exposed(sm.availability)) continue;
      const via = sm.evidence ? ` (\`${sm.evidence}\`)` : "";
      rows.push(
        `| **${meta.label}** ${SIGNAL_LABEL[s]}${via} (latest release) | ${aggs
          .map((a) => {
            const c = a.matrix.find((m) => m.ecosystem === e && m.signal === s);
            return shareText(c, sm.availability === "inferred");
          })
          .join(" | ")} |`,
      );
    }
    if (aggs.some((a) => a.tokenLockout.some((x) => x.ecosystem === e))) {
      rows.push(
        `| **${meta.label}** Token lockout (package) | ${aggs
          .map((a) => shareText(a.tokenLockout.find((x) => x.ecosystem === e)))
          .join(" | ")} |`,
      );
    }
  }
  if (rows.length === 0) return [];
  return [
    "## 7. Additional scraped signals",
    "",
    `| Measurement | ${aggs.map((a) => `Share (${a.layer})`).join(" | ")} |`,
    `|---|${aggs.map(() => "---").join("|")}|`,
    ...rows,
  ];
}

/** 8: overlap of the two samples and the random draw's accounting (random layer only). */
function sampleAccounting({ snap, label }: Paper, draws: readonly DrawRecord[]): string[] {
  return [
    "## 8. Sample overlap & random draw accounting",
    "",
    "| Platform | Top | Random | In both |",
    "|---|---:|---:|---:|",
    ...snap.overlap.map((o) => `| ${label(o.ecosystem)} | ${o.top} | ${o.random} | ${o.both} |`),
    "",
      ...(draws.length > 0
      ? [
          "| Platform | Name list | Names listed | Checked | Not packages | Active | Active share | Seed |",
          "|---|---|---:|---:|---:|---:|---:|---|",
          ...draws.map((d) => {
            const pkgs = d.checked - (d.notPackages ?? 0);
            const [lo, hi] = wilson(d.accepted, pkgs) ?? [null, null];
            return `| ${label(d.ecosystem)} | ${d.method} | ${d.listed} | ${d.checked} | ${d.notPackages ?? 0} | ${d.accepted} | ${pkgs ? pctText(d.accepted / pkgs) : "–"} ${intervalText(lo, hi)} | \`${d.seed}\` |`;
          }),
          "",
        ]
      : []),
  ];
}
