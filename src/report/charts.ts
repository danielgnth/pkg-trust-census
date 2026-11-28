/**
 * Static SVG figures for the paper: the adoption heatmap, the threat coverage matrix, the curated
 * fact grids, and one adoption-over-time chart per matrix signal. Drawn with Observable Plot, rendered headlessly via
 * linkedom; `figure` adds the title, legend and notes around one or more Plot panels.
 * Colours are plain hex attributes rather than CSS variables so the files survive conversion
 * to PDF (rsvg, Inkscape) for LaTeX.
 *
 * Light mode only, deliberately: these are print figures. Each mark carries a <title>
 * so a browser shows the exact counts on hover, and the same numbers are in the CSVs.
 */

import * as Plot from "@observablehq/plot";
import { parseHTML } from "linkedom";
import { ECOSYSTEMS, MATRIX_SIGNALS, type EcosystemId, type ReportSignalId } from "../types.ts";
import type { Aggregate, MatrixCell, SeriesPoint } from "../stages/aggregate.ts";
import { ECOSYSTEM_LABEL, LAYER_LABEL, NO_UPLOAD, PUBLISH_CREDENTIAL, SIGNAL_LABEL, WITHDRAWAL_BLIND, WITHDRAWAL_LABEL, humanDate, humanMonth, pctSmall, pctText } from "./labels.ts";
import { THREATS, cellActors, cellLevel, cellUncertain, coverageOf, levelText, type CoverageLevel, type MeasuredId } from "../facts/coverage.ts";
import { BASELINE_PROPERTIES, BASELINE_VERIFIED, baselineOf, type BaselineProperty, type BaselineValue } from "../facts/baseline.ts";
import { POLICIES_VERIFIED, POLICY_PROPERTIES, policyOf, type PolicyProperty } from "../facts/policies.ts";
import { SIGSTORE_SIGNAL, bestClient, sigstoreOf, type SigstoreFact } from "../facts/sigstore.ts";
import { PQC_LAYERS, PQC_VERIFIED, pqcOf, type PqcStatus } from "../facts/pqc.ts";

const FONT = "system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const SURFACE = "#fcfcfb";
const INK = "#0b0b0b";
const INK_2 = "#52514e";
const MUTED = "#8a8984";
const GRID = "#e6e5e1";
const NEUTRAL = "#f0efec";
const OUTLINE = "#c9c8c2";
const HATCH_FILL = "url(#hatch)";

/** Sequential blue, steps 100 → 700. */
const RAMP = ["#cde2fb", "#b7d3f6", "#9ec5f4", "#86b6ef", "#6da7ec", "#5598e7", "#3987e5", "#2a78d6", "#256abf", "#1c5cab", "#184f95", "#104281", "#0d366b"] as const;

/**
 * Categorical slots in fixed order, one per ecosystem, so an ecosystem keeps its colour
 * in every chart regardless of which others are present. Validated (light surface):
 * worst adjacent CVD ΔE 9.1, normal-vision ΔE 19.6. Three slots sit below 3:1 contrast,
 * so every chart carries a legend and direct end labels.
 */
const SERIES: Record<EcosystemId, string> = {
  pypi: "#2a78d6",
  npm: "#eb6834",
  crates: "#1baf7a",
  rubygems: "#eda100",
  go: "#e87ba4",
  maven: "#008300",
  packagist: "#4a3aa7",
};

const HATCH = `<pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="${NEUTRAL}"/><line x1="0" y1="0" x2="0" y2="6" stroke="${OUTLINE}" stroke-width="2"/></pattern>`;

const { document } = parseHTML("<!doctype html><html><body></body></html>");
/** Plot's typings expect the browser DOM, which this headless build does not include. */
const doc = document as never;
type Rendered = { outerHTML: string; getAttribute(name: string): string | null };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------------------------------------------------------------------------------------
// Frame: Plot draws the data; the frame adds what Plot renders as HTML (titles, swatches).

interface Panel {
  svg: string;
  width: number;
  height: number;
}

/** Renders a Plot. Fills and strokes are literal colours (identity scale) unless overridden. */
function plot(options: Plot.PlotOptions): Panel {
  const el = Plot.plot({
    document: doc,
    color: { type: "identity" },
    style: { color: INK, background: "transparent", fontFamily: FONT },
    ...options,
  }) as unknown as Rendered;
  return { svg: el.outerHTML, width: Number(el.getAttribute("width")), height: Number(el.getAttribute("height")) };
}

interface Swatch {
  label: string;
  fill: string;
  /** Pale fills get an outline so they do not vanish into the surface. */
  outline?: boolean;
  outlineColor?: string | undefined;
  dashed?: boolean;
  dashedStroke?: string | undefined;
  /** Draw a line sample (series colour) instead of a filled box. */
  line?: boolean;
}

function swatchAdvance(label: string, size = 11): number {
  return Math.ceil(38 + label.length * size * 0.56);
}

/**
 * A generous estimate of a text run's width: the frame is laid out without a browser, so it cannot
 * measure. Errs wide (0.6 em per character for system-ui, 0.62 bold) so the frame never cuts text off.
 */
function textWidth(text: string, size: number, bold = false): number {
  return Math.ceil(text.length * size * (bold ? 0.62 : 0.6));
}

function swatches(items: Swatch[], x0: number, y: number, size = 11): string {
  let x = x0;
  return items
    .map((s) => {
      const stroke = s.dashedStroke ?? INK_2;
      const outlineStroke = s.outlineColor ?? OUTLINE;
      const mark = s.line
        ? `<line x1="${x}" y1="${y + 5}" x2="${x + 16}" y2="${y + 5}" stroke="${s.fill}" stroke-width="2" stroke-linecap="round"/>`
        : `<rect x="${x}" y="${y}" width="14" height="10" rx="2" fill="${s.fill}"${s.dashed ? ` stroke="${stroke}" stroke-width="1.2" stroke-dasharray="3 2"` : s.outline || s.outlineColor ? ` stroke="${outlineStroke}" stroke-width="1.2"` : ""}/>`;
      const text = `<text x="${x + 22}" y="${y + 9}" font-size="${size}" fill="${INK_2}">${esc(s.label)}</text>`;
      x += swatchAdvance(s.label, size);
      return mark + text;
    })
    .join("");
}

/**
 * Title, subtitle and an optional legend row above the panels, notes below. Panels sit side
 * by side at their `x` offset.
 */
function figure(o: {
  title: string;
  subtitle: string;
  legend?: Array<Swatch | Panel>;
  panels: Array<Panel & { x?: number }>;
  notes?: string[];
}): string {
  const top = o.legend ? 80 : 56;
  const body = Math.max(...o.panels.map((p) => p.height));
  const notes = o.notes ?? [];
  const height = top + body + (notes.length ? 16 + notes.length * 14 : 0) + 8;

  const legend: string[] = [];
  let lx = 16;
  for (const item of o.legend ?? []) {
    if ("svg" in item) {
      legend.push(`<g transform="translate(${lx},54)">${item.svg}</g>`);
      lx += item.width + 16;
    } else {
      legend.push(swatches([item], lx, 58));
      lx += swatchAdvance(item.label, 11);
    }
  }
  // The frame covers its own text as well as the panels, so a narrow panel never cuts off a title,
  // legend or note.
  const width = Math.max(
    ...o.panels.map((p) => (p.x ?? 0) + p.width),
    16 + textWidth(o.title, 15, true) + 16,
    16 + textWidth(o.subtitle, 11) + 16,
    lx,
    ...notes.map((n) => 16 + textWidth(n, 10) + 16),
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}" color="${INK}">`,
    `<defs>${HATCH}</defs>`,
    `<rect width="${width}" height="${height}" fill="${SURFACE}"/>`,
    `<text x="16" y="24" font-size="15" font-weight="600" fill="${INK}">${esc(o.title)}</text>`,
    `<text x="16" y="42" font-size="11" fill="${INK_2}">${esc(o.subtitle)}</text>`,
    ...legend,
    ...o.panels.map((p) => `<g transform="translate(${p.x ?? 0},${top})">${p.svg}</g>`),
    ...notes.map((n, i) => `<text x="16" y="${top + body + 20 + i * 14}" font-size="10" fill="${MUTED}">${esc(n)}</text>`),
    `</svg>`,
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------------------
// Grids: ecosystem × column, one rounded cell each, printing its value so the reading never
// depends on colour.

interface GridColumn {
  id: string;
  label: string;
  /** Hover text on the column header. */
  question?: string;
  /** Columns sharing a group get one header spanning them. */
  group?: string;
}

interface GridCell {
  column: string;
  row: string;
  fill: string;
  ink: string;
  label: string;
  sub?: string | null;
  detail?: string | null;
  title: string;
  stroke?: string | undefined;
  dashed?: boolean;
  dashedStroke?: string | undefined;
  /** A state rather than a value ("no mechanism"): small regular type. */
  quiet?: boolean;
}

interface GridSpan {
  row: string;
  fromCol: string;
  toCol: string;
  label: string;
  stroke?: string | undefined;
}

const CELL_GAP = 2;

function grid(o: {
  columns: readonly GridColumn[];
  rows: string[];
  cells: GridCell[];
  cellW: number;
  cellH: number;
  colGap?: number;
  rowGap?: number;
  spans?: readonly GridSpan[];
  labelSize?: number;
}): Panel {
  const grouped = o.columns.some((c) => c.group);
  const hasSpans = Boolean(o.spans?.length);
  const colGap = o.colGap ?? CELL_GAP;
  const rowGap = o.rowGap ?? (hasSpans ? 28 : CELL_GAP);
  const marginTop = grouped ? (hasSpans ? 80 : 68) : hasSpans ? 56 : 52;
  const marginLeft = 120;
  const question = new Map(o.columns.map((c) => [c.id, c.question]));
  const label = new Map(o.columns.map((c) => [c.id, c.label]));
  const withDetail = o.cells.filter((c) => c.sub && c.detail);
  const withSub = o.cells.filter((c) => c.sub && !c.detail);
  const plain = o.cells.filter((c) => !c.sub && !c.detail && !c.quiet);
  const solid = o.cells.filter((c) => c.stroke && !c.dashed);
  const solidStrokes = [...new Set(solid.map((c) => c.stroke!))];
  const dashed = o.cells.filter((c) => c.dashed);
  const dashedStrokes = [...new Set(dashed.map((c) => c.dashedStroke ?? INK_2))];
  const cellInset = { insetTop: rowGap / 2, insetBottom: rowGap / 2, insetLeft: colGap / 2, insetRight: colGap / 2 };
  const borderInset = {
    insetTop: rowGap / 2 + 0.75,
    insetBottom: rowGap / 2 + 0.75,
    insetLeft: colGap / 2 + 0.75,
    insetRight: colGap / 2 + 0.75,
  };

  return plot({
    width: marginLeft + o.columns.length * (o.cellW + colGap) + 16,
    height: marginTop + o.rows.length * (o.cellH + rowGap),
    marginTop,
    marginLeft,
    marginRight: 16,
    marginBottom: 0,
    x: { domain: o.columns.map((c) => c.id), padding: 0, axis: null },
    y: { domain: o.rows, padding: 0, axis: null },
    marks: [
      Plot.axisX({
        anchor: "top",
        tickSize: 0,
        tickPadding: hasSpans ? 14 : 10,
        tickFormat: (id: string) => label.get(id),
        // Observable Plot's lineWidth is in ems (11px fontSize), not character count.
        lineWidth: (o.cellW - 12) / 11,
        fontSize: 11,
        fontWeight: 600,
        fill: INK_2,
        label: null,
        title: (id: string) => question.get(id) ?? null,
      }),
      Plot.axisY({ tickSize: 0, tickPadding: 10, fontSize: 12, fill: INK, label: null }),
      grouped ? groupHeaders(o.columns, marginTop, colGap, hasSpans) : null,
      Plot.cell(o.cells, { x: "column", y: "row", fill: "fill", ...cellInset, rx: 4, title: "title" }),
      ...solidStrokes.map((stroke) =>
        Plot.cell(
          solid.filter((c) => c.stroke === stroke),
          { x: "column", y: "row", fill: "none", stroke, strokeWidth: 1.5, ...borderInset, rx: 4 },
        ),
      ),
      ...dashedStrokes.map((stroke) =>
        Plot.cell(
          dashed.filter((c) => (c.dashedStroke ?? INK_2) === stroke),
          { x: "column", y: "row", fill: "none", stroke, strokeWidth: 1.5, strokeDasharray: "4 3", ...borderInset, rx: 4 },
        ),
      ),
      hasSpans ? spanCapsules(o.spans!, rowGap, colGap) : null,
      Plot.text(plain, { x: "column", y: "row", text: "label", fill: "ink", fontSize: o.labelSize ?? 13, fontWeight: 600 }),
      Plot.text(o.cells.filter((c) => c.quiet), { x: "column", y: "row", text: "label", fill: "ink", fontSize: 11 }),
      Plot.text(withSub, { x: "column", y: "row", text: "label", fill: "ink", fontSize: o.labelSize ?? 13, fontWeight: 600, dy: -6 }),
      Plot.text(withSub, { x: "column", y: "row", text: "sub", fill: "ink", fontSize: 10, fillOpacity: 0.85, dy: 9 }),
      Plot.text(withDetail, { x: "column", y: "row", text: "label", fill: "ink", fontSize: o.labelSize ?? 13, fontWeight: 600, dy: -14 }),
      Plot.text(withDetail, { x: "column", y: "row", text: "sub", fill: "ink", fontSize: 10, fontWeight: 500, fillOpacity: 0.92, dy: 2 }),
      Plot.text(withDetail, { x: "column", y: "row", text: "detail", fill: "ink", fontSize: 9.5, fillOpacity: 0.85, dy: 16 }),
    ],
  });
}

function svgEl(tag: string, attrs: Record<string, string | number>, text?: string) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

/** One label and rule above each run of columns sharing a group. */
function groupHeaders(columns: readonly GridColumn[], marginTop: number, colGap = CELL_GAP, hasSpans = false): Plot.RenderFunction {
  return (_index, scales) => {
    const x = scales.x!;
    const step = (x as unknown as { bandwidth(): number }).bandwidth?.() ?? 0;
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const yRule = hasSpans ? marginTop - 44 : marginTop - 42;
    const yText = yRule - 8;
    let j = 0;
    while (j < columns.length) {
      let k = j;
      while (k + 1 < columns.length && columns[k + 1]!.group === columns[j]!.group) k++;
      const group = columns[j]!.group;
      if (group) {
        const x1 = x(columns[j]!.id)! + colGap / 2;
        const x2 = x(columns[k]!.id)! + step - colGap / 2;
        g.appendChild(svgEl("text", { x: (x1 + x2) / 2, y: yText, "font-size": 11, "font-weight": 600, fill: INK, "text-anchor": "middle" }, group));
        g.appendChild(svgEl("line", { x1, y1: yRule, x2, y2: yRule, stroke: GRID, "stroke-width": 1.5 }));
      }
      j = k + 1;
    }
    return g as never;
  };
}

/** Draw an outer capsule border and top pill label around contiguous coupled cells. */
function spanCapsules(spans: readonly GridSpan[], rowGap: number, colGap: number): Plot.RenderFunction {
  return (_index, scales) => {
    const x = scales.x!;
    const y = scales.y!;
    const colStep = (x as unknown as { bandwidth(): number }).bandwidth?.() ?? 0;
    const rowStep = (y as unknown as { bandwidth(): number }).bandwidth?.() ?? 0;
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    for (const s of spans) {
      const xLeft = x(s.fromCol);
      const xRight = x(s.toCol);
      const yTop = y(s.row);
      if (xLeft == null || xRight == null || yTop == null) continue;
      const rx1 = xLeft + colGap / 2 - 2.5;
      const rx2 = xRight + colStep - colGap / 2 + 2.5;
      const ry1 = yTop + rowGap / 2 - 2.5;
      const ry2 = yTop + rowStep - rowGap / 2 + 2.5;
      const stroke = s.stroke ?? "#1c5cab";
      const cx = (rx1 + rx2) / 2;
      const pillW = Math.min(rx2 - rx1 - 12, Math.max(120, s.label.length * 5.6 + 18));
      const pillH = 15;
      const py = ry1 - pillH + 1;
      g.appendChild(svgEl("rect", { x: rx1, y: ry1, width: rx2 - rx1, height: ry2 - ry1, rx: 6, fill: "none", stroke, "stroke-width": 1.75 }));
      g.appendChild(svgEl("rect", { x: cx - pillW / 2, y: py, width: pillW, height: pillH, rx: 4, fill: "#eaf2fc", stroke, "stroke-width": 1.2 }));
      g.appendChild(svgEl("text", { x: cx, y: py + 10.5, "font-size": 9.5, "font-weight": 600, fill: stroke, "text-anchor": "middle" }, s.label));
    }
    return g as never;
  };
}

function present(agg: Aggregate): EcosystemId[] {
  return ECOSYSTEMS.filter((e) => agg.coverage.some((c) => c.ecosystem === e));
}

const isMatrixSignal = (s: ReportSignalId) => (MATRIX_SIGNALS as readonly ReportSignalId[]).includes(s);

// ---------------------------------------------------------------------------------------
// Adoption matrix

/** `MATRIX_SIGNALS`, ordered so that columns read from one mechanism are adjacent and form spans. */
const MATRIX_COLUMNS: readonly GridColumn[] = [
  { id: "identity_publish", label: SIGNAL_LABEL.identity_publish, group: "Publishing" },
  { id: "signed_claim", label: SIGNAL_LABEL.signed_claim, group: "Signed claim" },
  { id: "source_named", label: SIGNAL_LABEL.source_named, group: "Signed claim" },
];

type MatrixCellMode = "opt_in" | "policy" | "unverified";

interface MatrixCellMeta {
  mode: MatrixCellMode;
  sub: string;
  detail: string;
}

const MATRIX_CELL_META: Record<string, MatrixCellMeta> = {
  "pypi/identity_publish": { mode: "opt_in", sub: "Trusted Publishing", detail: "inferred via PEP 740" },
  "pypi/signed_claim": { mode: "opt_in", sub: "PEP 740 attestation", detail: "Sigstore" },
  "pypi/source_named": { mode: "opt_in", sub: "certificate names repo + commit", detail: "Fulcio extensions" },
  "npm/identity_publish": { mode: "opt_in", sub: "Trusted Publisher", detail: "_npmUser.trustedPublisher" },
  "npm/signed_claim": { mode: "opt_in", sub: "dist.attestations", detail: "Sigstore" },
  "npm/source_named": { mode: "opt_in", sub: "SLSA statement names repo + commit", detail: "resolvedDependencies" },
  "crates/identity_publish": { mode: "opt_in", sub: "Trusted Publishing", detail: "trustpub_data (unsigned)" },
  "rubygems/identity_publish": { mode: "opt_in", sub: "Trusted Publisher", detail: "push log / attestation" },
  "rubygems/signed_claim": { mode: "opt_in", sub: "Sigstore bundle", detail: "gem cert not exposed" },
  "rubygems/source_named": { mode: "opt_in", sub: "certificate names repo + commit", detail: "Fulcio extensions" },
  "maven/signed_claim": { mode: "policy", sub: "PGP .asc (not verified)", detail: "mandatory at upload" },
  "maven/source_named": { mode: "opt_in", sub: ".sigstore.json certificate", detail: "optional bundle" },
};

/** `SHARED_MECHANISM` as spans: one capsule over the columns that read one mechanism. */
const MATRIX_SPANS: ReadonlyArray<{ ecosystem: EcosystemId; fromCol: ReportSignalId; toCol: ReportSignalId; label: string }> = [
  { ecosystem: "pypi", fromCol: "identity_publish", toCol: "signed_claim", label: "⇄ 1 mechanism: PEP 740 attestation" },
];

const POLICY_STYLE = {
  stroke: "#2b726b",
  ink: "#133b37",
  fillFor: (pct: number) => (pct >= 0.9 ? "#cbe7e4" : pct >= 0.5 ? "#d9eeec" : "#e5f3f2"),
} as const;

const UNVERIFIED_STYLE = {
  fill: "#f9efd9",
  dashedStroke: "#b78121",
  ink: "#593c06",
} as const;

export function matrixSvg(agg: Aggregate): string {
  const ecosystems = ECOSYSTEMS.filter((e) => agg.matrix.some((c) => c.ecosystem === e));
  const step = (p: number) => Math.min(RAMP.length - 1, Math.floor(p * RAMP.length));
  const cells: GridCell[] = agg.matrix
    .filter((c) => ecosystems.includes(c.ecosystem) && isMatrixSignal(c.signal))
    .map((c) => {
      const base = { column: c.signal, row: ECOSYSTEM_LABEL[c.ecosystem] };
      const meta = MATRIX_CELL_META[`${c.ecosystem}/${c.signal}`];
      const title =
        `${ECOSYSTEM_LABEL[c.ecosystem]} · ${SIGNAL_LABEL[c.signal]}: ${c.availability}${c.mandatory ? ", mandatory" : ""} ` +
        `· true ${c.t}, false ${c.f}, unknown ${c.u} of ${c.n}${meta ? ` · ${meta.sub} (${meta.detail})` : ""}`;
      if (c.signal === "identity_publish" && NO_UPLOAD.has(c.ecosystem)) {
        return { ...base, fill: NEUTRAL, ink: INK_2, label: "n/a: the forge account publishes", title, quiet: true };
      }
      if (c.availability === "no_mechanism" || c.availability === "not_exposed" || c.n === 0 || c.pct == null) {
        const label = c.availability === "no_mechanism" ? "no mechanism" : c.availability === "not_exposed" ? "not exposed" : "no data";
        return { ...base, fill: c.availability === "not_exposed" ? HATCH_FILL : NEUTRAL, ink: INK_2, label, title, quiet: true };
      }
      const bound = c.availability === "inferred" && c.u > 0 ? "≥ " : "";
      const label = `${bound}${pctText(c.pct)} (${c.t}/${c.n})`;
      const sub = meta?.sub ?? `${c.t}/${c.n}`;
      const detail = meta?.detail ?? (c.mandatory ? "mandatory" : c.availability);
      if (meta?.mode === "policy") {
        return { ...base, fill: POLICY_STYLE.fillFor(c.pct), ink: POLICY_STYLE.ink, stroke: POLICY_STYLE.stroke, label, sub, detail, title };
      }
      if (meta?.mode === "unverified") {
        return {
          ...base,
          fill: UNVERIFIED_STYLE.fill,
          ink: UNVERIFIED_STYLE.ink,
          dashed: true,
          dashedStroke: UNVERIFIED_STYLE.dashedStroke,
          label,
          sub,
          detail,
          title,
        };
      }
      return {
        ...base,
        fill: RAMP[step(c.pct)]!,
        // White text on the darker half of the ramp, ink on the lighter half.
        ink: step(c.pct) >= 6 ? "#ffffff" : INK,
        label,
        sub,
        detail,
        title,
      };
    });
  const ramp = plot({
    width: 316,
    height: 30,
    margin: 0,
    marginBottom: 16,
    x: { domain: RAMP.map((_, i) => i), padding: 0, axis: null },
    marks: [
      Plot.cell(RAMP, { x: (_, i) => i, fill: (c) => c }),
      Plot.text(["0%"], { frameAnchor: "bottom-left", dy: 13, fontSize: 10, fill: INK_2 }),
      Plot.text(["Publisher opt-in (cryptographic / observed)"], { frameAnchor: "bottom", dy: 13, fontSize: 10, fill: INK_2 }),
      Plot.text(["100%"], { frameAnchor: "bottom-right", dy: 13, fontSize: 10, fill: INK_2 }),
    ],
  });
  const spans: GridSpan[] = MATRIX_SPANS.filter((s) => ecosystems.includes(s.ecosystem)).map((s) => ({
    row: ECOSYSTEM_LABEL[s.ecosystem],
    fromCol: s.fromCol,
    toCol: s.toCol,
    label: s.label,
  }));
  const notes = [
    "≥ marks a lower bound (unknowns count as not adopted). A capsule spans columns read from one mechanism: one piece of evidence, not two.",
    "Blue cells show publisher opt-in; teal cells show registry-wide rules. Signed counts signed and source named together; Maven's signed is",
    "the mandatory PGP .asc (present, not verified). Source named: the signed content names repository and commit.",
  ];
  return figure({
    title: "Trusted publishing and signed claim strength, latest version",
    subtitle: `Share of sampled packages whose latest release carries the signal (${LAYER_LABEL[agg.layer]}) · snapshot ${humanDate(agg.asOf)}`,
    legend: [
      ramp,
      { label: "Registry-wide rule", fill: "#d9eeec", outlineColor: POLICY_STYLE.stroke },
      { label: "no mechanism", fill: NEUTRAL, outline: true },
      { label: "not exposed", fill: HATCH_FILL, outline: true },
    ],
    panels: [grid({ columns: MATRIX_COLUMNS, rows: ecosystems.map((e) => ECOSYSTEM_LABEL[e]), cells, cellW: 204, cellH: 62, colGap: 8, spans, labelSize: 13 })],
    notes,
  });
}

// ---------------------------------------------------------------------------------------
// Curated fact grids

/**
 * Ordinal yes/partial/no/n/a values take steps of the matrix's sequential blue: "yes"
 * darkest, "partial" mid. "No" and "n/a" stay off the ramp, as the matrix's no-mechanism
 * and not-exposed cells do.
 */
const VALUE_STYLE: Record<BaselineValue, { fill: string; ink: string }> = {
  yes: { fill: RAMP[9]!, ink: "#ffffff" },
  partial: { fill: RAMP[4]!, ink: INK },
  no: { fill: NEUTRAL, ink: INK_2 },
  "n/a": { fill: HATCH_FILL, ink: INK_2 },
};

const valueSwatch = (v: BaselineValue, label: string = v): Swatch => ({ label, fill: VALUE_STYLE[v].fill, outline: v === "no" || v === "n/a" });

const BASELINE_SHORT: Record<string, string> = {
  "pypi/immutable_versions": "14-day release lock",
  "crates/immutable_versions": "yanked only (>72 h)",
  "go/immutable_versions": "proxy + sumdb pinned",
  "packagist/immutable_versions": "stable commits only",
  "maven/install_verifies_hash": "Maven 3 warns; 4 fails",
  "packagist/install_verifies_hash": "empty dist.shasum",
  "pypi/lockfile_pins_hashes": "opt-in (uv / PEP 751)",
  "rubygems/lockfile_pins_hashes": "opt-in (CHECKSUMS)",
  "maven/lockfile_pins_hashes": "plugins only",
  "packagist/lockfile_pins_hashes": "commit pin, no hash",
  "pypi/client_verifies_signature": "no PEP 458 / pip verify",
  "npm/client_verifies_signature": "opt-in (npm audit)",
  "rubygems/client_verifies_signature": "opt-in (-P Medium)",
  "go/client_verifies_signature": "sum.golang.org default",
  "maven/client_verifies_signature": "plugin needed",
  "pypi/scoped_expiring_tokens": "scoped, no expiry",
  "npm/scoped_expiring_tokens": "90-day write limit",
  "maven/scoped_expiring_tokens": "expiry only, unscoped",
  "pypi/no_install_code_execution": "wheels safe; sdist runs",
  "npm/no_install_code_execution": "scripts opt-in (v12)",
  "crates/no_install_code_execution": "build.rs / proc-macros",
  "rubygems/no_install_code_execution": "native extconf.rb runs",
  "maven/no_install_code_execution": "plugins / pre-JDK23 apt",
  "packagist/no_install_code_execution": "allow-plugins opt-in",
};

const POLICY_SHORT: Record<string, string> = {
  "pypi/mfa_required": "all accounts, at login",
  "npm/mfa_required": "high-impact maintainers",
  "rubygems/mfa_required": "> 180M dl; per-gem opt-in",
  "crates/mfa_required": "tokens only",
  "maven/mfa_required": "optional, login only",
  "packagist/mfa_required": "optional; planned",
  "go/mfa_required": "no accounts",
  "maven/owned_namespaces": "domain TXT / io.github.*",
  "go/owned_namespaces": "domain / repo path",
  "packagist/owned_namespaces": "first-claimer vendor",
  "npm/owned_namespaces": "@scope only; root open",
  "pypi/owned_namespaces": "flat namespace",
  "crates/owned_namespaces": "flat namespace",
  "rubygems/owned_namespaces": "flat namespace",
  "pypi/confusable_names_blocked": "l/i/o + punct folding",
  "npm/confusable_names_blocked": "punct folding only",
  "crates/confusable_names_blocked": "-/_ canonicalized",
  "rubygems/confusable_names_blocked": "case/-/_ on top gems",
  "packagist/confusable_names_blocked": "edit-dist 1 on ≥1M dl",
  "go/confusable_names_blocked": "domain / repo path",
  "maven/confusable_names_blocked": "under owned groupId",
  "rubygems/upload_scanning": "static + dynamic + review",
  "packagist/upload_scanning": "Aikido malware feed",
  "pypi/upload_scanning": "Observer reports only",
  "npm/upload_scanning": "undisclosed detection",
  "crates/upload_scanning": "typosquat alerts only",
  "maven/upload_scanning": "PGP / schema check only",
  "go/withdraw_keeps_lockfiles": "go.mod retract",
  "npm/withdraw_keeps_lockfiles": "deprecate warns only",
  "packagist/withdraw_keeps_lockfiles": "forge holds archives",
  "rubygems/withdraw_keeps_lockfiles": "yank deletes .gem",
  "maven/withdraw_keeps_lockfiles": "no withdrawal",
  "npm/deletion_restricted": "after 72 h / >300 dl",
  "crates/deletion_restricted": "after 72 h / >1 owner",
  "packagist/deletion_restricted": "soft delete; forge open",
  "pypi/deletion_restricted": "owners can delete",
  "rubygems/deletion_restricted": "yank deletes file",
  "packagist/client_blocks_advisories": "blocks on update",
  "npm/client_blocks_advisories": "audit warns, installs",
  "pypi/client_blocks_advisories": "pip-audit separate",
  "crates/client_blocks_advisories": "cargo-audit separate",
  "rubygems/client_blocks_advisories": "bundler-audit sep.",
  "go/client_blocks_advisories": "govulncheck sep.",
  "maven/client_blocks_advisories": "SCA plugin separate",
};

function factGridSvg(o: {
  agg: Aggregate;
  title: string;
  subtitle: string;
  columns: readonly GridColumn[];
  cell: (e: EcosystemId, column: string) => { value: BaselineValue; since?: string; note: string };
  short?: Record<string, string>;
  note: string;
}): string {
  const ecosystems = present(o.agg);
  const cells: GridCell[] = ecosystems.flatMap((e) =>
    o.columns.map((c) => {
      const b = o.cell(e, c.id);
      const since = b.since ? `since ${humanMonth(b.since)}` : null;
      const hint = o.short?.[`${e}/${c.id}`] ?? null;
      const sub = hint ?? since;
      const detail = hint && since ? since : null;
      return {
        column: c.id,
        row: ECOSYSTEM_LABEL[e],
        ...VALUE_STYLE[b.value],
        label: b.value,
        sub,
        detail,
        title: `${ECOSYSTEM_LABEL[e]} · ${c.label}: ${b.value}${since ? ` (${since})` : ""}. ${b.note}`,
      };
    }),
  );
  return figure({
    title: o.title,
    subtitle: o.subtitle,
    legend: (["yes", "partial", "no", "n/a"] as const).map((v) => valueSwatch(v)),
    panels: [grid({ columns: o.columns, rows: ecosystems.map((e) => ECOSYSTEM_LABEL[e]), cells, cellW: 138, cellH: 56, colGap: 4 })],
    notes: [o.note],
  });
}

/**
 * The registry baseline as a grid: ecosystem × property, one categorical value per cell.
 * Ecosystem-level and curated, so the subtitle says so, and the hover title carries the note.
 */
export function baselineSvg(agg: Aggregate): string {
  return factGridSvg({
    agg,
    title: "Registry baseline: what the default toolchain protects",
    subtitle: `Ecosystem defaults from primary sources, verified ${humanDate(BASELINE_VERIFIED, true)} · snapshot ${humanDate(agg.asOf)}`,
    columns: BASELINE_PROPERTIES,
    cell: (e, id) => baselineOf(e, id as BaselineProperty),
    short: BASELINE_SHORT,
    note: '"since" marks a value that changed recently, so the backfill quarters predate it. Hover a cell for the full rule; sources in baseline.md.',
  });
}

const POLICY_GROUP_LABEL: Record<(typeof POLICY_PROPERTIES)[number]["group"], string> = {
  accounts: "Accounts",
  governance: "Governance: keeping malicious packages out",
  containment: "Containment: after a bad release",
};

/** Accounts (MFA), governance (what keeps malicious names out) and containment (what happens after). */
export function policiesSvg(agg: Aggregate): string {
  return factGridSvg({
    agg,
    title: "Registry governance and incident containment",
    subtitle: `Registry rules from primary sources and registry code, verified ${humanDate(POLICIES_VERIFIED, true)} · snapshot ${humanDate(agg.asOf)}`,
    columns: POLICY_PROPERTIES.map((p) => ({ ...p, group: POLICY_GROUP_LABEL[p.group] })),
    cell: (e, id) => policyOf(e, id as PolicyProperty),
    short: POLICY_SHORT,
    note: '"since" marks a recent change. Hover a cell for the rule and its source; full notes and links in policies.md.',
  });
}

// ---------------------------------------------------------------------------------------
// Horizontal bars: a pale 0–100% track with the share drawn inside it.

const TRACK = 18;
const BAR = 10;

/** Track and share bar per row, centred in a band of height `rowH`. */
function shareBars<T>(rows: T[], o: { y: (d: T) => string; share: (d: T) => number; title: (d: T) => string; rowH: number; max?: number }): Plot.Markish[] {
  const inset = (h: number) => (o.rowH - CELL_GAP - h) / 2;
  const max = o.max ?? 1;
  const minW = max * 0.006;
  return [
    Plot.barX(rows, { x1: 0, x2: max, y: o.y, fill: NEUTRAL, rx: 4, insetTop: inset(TRACK), insetBottom: inset(TRACK), title: o.title }),
    Plot.barX(rows.filter((d) => o.share(d) > 0), {
      x1: 0,
      x2: (d: T) => Math.max(o.share(d), minW),
      y: o.y,
      fill: RAMP[9],
      rx2: 4,
      insetTop: inset(BAR),
      insetBottom: inset(BAR),
      title: o.title,
    }),
  ];
}

function niceScale(peak: number, minMax = 0.1): { max: number; ticks: number[] } {
  const candidates = [0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.75, 0.8, 1];
  const max = peak <= 0 ? minMax : (candidates.find((c) => c >= minMax && c >= peak * 1.08) ?? 1);
  const step = max <= 0.1 ? 0.02 : max <= 0.3 ? 0.05 : max <= 0.6 ? 0.1 : 0.25;
  const ticks: number[] = [];
  for (let v = 0; v <= max + 1e-9; v += step) ticks.push(Number(v.toFixed(4)));
  if (ticks.at(-1)! < max - 1e-9) ticks.push(max);
  return { max, ticks };
}

/**
 * Sigstore per registry: three policy cells (accepts bundles, registry checks them, the best
 * any install client does) and one bar, the share of sampled latest releases that carry a
 * bundle. Registries without Sigstore show their nearest equivalent in place of the bar.
 * Rows run from earliest adopter to none, so the order reads as a timeline.
 */
export function sigstoreSvg(agg: Aggregate): string {
  const rank = (f: SigstoreFact) => (f.status === "yes" ? 0 : f.status === "planned" ? 1 : 2);
  const ecosystems = present(agg).sort((a, b) => {
    const fa = sigstoreOf(a);
    const fb = sigstoreOf(b);
    return rank(fa) - rank(fb) || (fa.since ?? "").localeCompare(fb.since ?? "");
  });
  const rows = ecosystems.map((e) => ECOSYSTEM_LABEL[e]);
  const cellH = 44;

  const cells: GridCell[] = ecosystems.flatMap((e) => {
    const f = sigstoreOf(e);
    const name = ECOSYSTEM_LABEL[e];
    const best = bestClient(f);
    const accepts: BaselineValue = f.status === "yes" ? "yes" : f.status === "planned" ? "partial" : "no";
    const reg: BaselineValue = f.registryVerifies === "yes" ? "yes" : f.registryVerifies === "n/a" ? "n/a" : "no";
    const cv: BaselineValue = best.verifies === "yes" ? "yes" : best.verifies === "opt-in" ? "partial" : best.verifies === "n/a" ? "n/a" : "no";
    return [
      { column: "accepts", row: name, ...VALUE_STYLE[accepts], label: f.status, sub: f.since ? `since ${humanMonth(f.since)}` : null, title: `${name}: ${f.signs}` },
      { column: "registry", row: name, ...VALUE_STYLE[reg], label: f.registryVerifies, title: `${name}: registry verifies bundles at upload: ${f.registryVerifies}` },
      {
        column: "client",
        row: name,
        ...VALUE_STYLE[cv],
        label: best.verifies,
        sub: best.verifies === "opt-in" ? best.client : null,
        title: `${name} install clients: ${f.clients.map((c) => `${c.client} ${c.verifies}`).join("; ")}`,
      },
    ];
  });
  const left = grid({
    columns: [
      { id: "accepts", label: "Accepts bundles" },
      { id: "registry", label: "Registry checks at upload" },
      { id: "client", label: "Best install client" },
    ],
    rows,
    cells,
    cellW: 120,
    cellH,
  });

  type Row = { eco: EcosystemId; name: string; f: SigstoreFact; t: number; n: number; pct: number | null; gpgPct: number | null };
  const data: Row[] = ecosystems.map((e) => {
    const c = agg.matrix.find((m) => m.ecosystem === e && m.signal === SIGSTORE_SIGNAL);
    const sig = e === "maven" ? agg.matrix.find((m) => m.ecosystem === e && m.signal === "pgp_signature") : undefined;
    const gpgPct = sig && sig.pct != null && sig.pct > (c?.pct ?? 0) ? sig.pct : null;
    return { eco: e, name: ECOSYSTEM_LABEL[e], f: sigstoreOf(e), t: c?.t ?? 0, n: c?.n ?? 0, pct: c?.pct ?? null, gpgPct };
  });
  const measured = data.filter((d) => d.f.status === "yes" && d.pct != null);
  const instead = data.filter((d) => !measured.includes(d));
  const rightTop = 52;
  const right = plot({
    width: 22 + 240 + 160,
    height: rightTop + rows.length * (cellH + CELL_GAP),
    marginTop: rightTop,
    marginLeft: 22,
    marginRight: 160,
    marginBottom: 0,
    x: { domain: [0, 1], axis: null },
    y: { domain: rows, padding: 0, axis: null },
    marks: [
      Plot.text(["Latest releases with a bundle"], { frameAnchor: "top-left", dy: -25, fontSize: 11, fontWeight: 600, fill: INK_2 }),
      Plot.text(["share of sampled packages"], { frameAnchor: "top-left", dy: -12, fontSize: 11, fill: MUTED }),
      ...shareBars(measured, {
        y: (d) => d.name,
        share: (d) => d.pct!,
        title: (d) => `${d.name}: ${d.t} of ${d.n} sampled latest releases carry a Sigstore bundle${d.gpgPct != null ? ` (${pctText(d.gpgPct)} carry GPG signatures)` : ""}`,
        rowH: cellH + CELL_GAP,
      }),
      Plot.text(measured, {
        x: 1,
        y: "name",
        dx: 10,
        textAnchor: "start",
        fontSize: 11,
        text: (d: Row) => `${pctText(d.pct)} (${d.t}/${d.n})${d.gpgPct != null ? ` · ${pctText(d.gpgPct)} GPG` : ""}`,
      }),
      Plot.text(instead, { x: 0, y: "name", textAnchor: "start", fontSize: 11, fill: INK_2, text: (d: Row) => `instead: ${d.f.similarShort}`, title: (d: Row) => d.f.similar }),
    ],
  });

  return figure({
    title: "Sigstore across registries",
    subtitle: `Who accepts Sigstore bundles, who checks them, and how many ${LAYER_LABEL[agg.layer]} ship one · snapshot ${humanDate(agg.asOf)}`,
    legend: [valueSwatch("yes"), valueSwatch("partial", "opt-in / planned"), valueSwatch("no"), valueSwatch("n/a")],
    panels: [left, { ...right, x: left.width }],
    notes: ['"Best install client" is the strongest default or opt-in check among the clients listed in sigstore.md, newer ones included. Maven Central mandates GPG (.asc), shown alongside Sigstore.'],
  });
}

/**
 * Post-quantum status is ordinal too: safe darkest, partial mid, vulnerable off the ramp,
 * and "weak" (SHA-1, MD5) highlighted in red with a dashed border because it fails today.
 */
const PQC_STYLE: Record<PqcStatus, { fill: string; ink: string; label: string }> = {
  safe: { fill: RAMP[9]!, ink: "#ffffff", label: "PQ-safe" },
  partial: { fill: RAMP[4]!, ink: INK, label: "partly PQ-safe" },
  vulnerable: { fill: NEUTRAL, ink: INK_2, label: "quantum-vulnerable" },
  weak: { fill: "#fde8e8", ink: "#8c1d18", label: "⚠ weak already" },
  "n/a": { fill: HATCH_FILL, ink: INK_2, label: "not used" },
};
const WEAK_STROKE = "#c94a44";

/**
 * Every cryptographic mechanism in the publish → install chain, per ecosystem, coloured by
 * what a cryptographically relevant quantum computer would do to it. Each cell names the
 * primitive; the hover title carries the reasoning.
 */
export function pqcSvg(agg: Aggregate): string {
  const ecosystems = present(agg);
  const cells: GridCell[] = ecosystems.flatMap((e) =>
    PQC_LAYERS.map((l) => {
      const p = pqcOf(e, l.id);
      const st = PQC_STYLE[p.status];
      return {
        column: l.id,
        row: ECOSYSTEM_LABEL[e],
        fill: st.fill,
        ink: st.ink,
        label: p.primitive,
        sub: p.status === "n/a" ? null : st.label,
        dashed: p.status === "weak",
        dashedStroke: p.status === "weak" ? WEAK_STROKE : undefined,
        title: `${ECOSYSTEM_LABEL[e]} · ${l.label}: ${p.primitive} (${st.label}). ${p.note}`,
      };
    }),
  );
  return figure({
    title: "Post-quantum exposure, publish to install",
    subtitle: `What a cryptographically relevant quantum computer would break · verified ${humanDate(PQC_VERIFIED, true)}, TLS measured live · snapshot ${humanDate(agg.asOf)}`,
    legend: (["safe", "partial", "vulnerable", "weak", "n/a"] as const).map((s) => ({
      label: PQC_STYLE[s].label,
      fill: PQC_STYLE[s].fill,
      outline: s === "vulnerable" || s === "n/a",
      dashed: s === "weak",
      dashedStroke: s === "weak" ? WEAK_STROKE : undefined,
    })),
    panels: [grid({ columns: PQC_LAYERS, rows: ecosystems.map((e) => ECOSYSTEM_LABEL[e]), cells, cellW: 136, cellH: 44, labelSize: 12 })],
    notes: [
      "Hashes and symmetric secrets keep half their strength against a quantum computer (Grover); RSA, ECDSA and EdDSA are broken (Shor).",
      "Hybrid TLS (X25519MLKEM768) protects recorded traffic, not server authentication: every certificate is still RSA or ECDSA. Hover a cell for details.",
    ],
  });
}

/**
 * How the latest releases were published: trusted publishing (OIDC), an account credential,
 * or unknown, as one 100% bar per ecosystem. Parts of a whole, so a stacked bar; the three
 * parts take two ramp steps and the hatch, in reading order from strongest to unknown.
 */
export function publishAuthSvg(agg: Aggregate): string {
  const SEG = [
    { key: "t", label: "trusted publisher", fill: RAMP[9]! },
    { key: "f", label: "account credential", fill: RAMP[3]! },
    { key: "u", label: "unknown", fill: HATCH_FILL },
  ] as const;
  const cells = ECOSYSTEMS.flatMap((e) => agg.matrix.filter((c) => c.ecosystem === e && c.signal === "identity_publish"));
  const rows = cells.map((c) => ECOSYSTEM_LABEL[c.ecosystem]);
  const uploads = cells.filter((c) => !NO_UPLOAD.has(c.ecosystem) && c.n > 0);
  const segments = uploads.flatMap((c) =>
    SEG.filter((s) => c[s.key] > 0).map((s) => ({
      row: ECOSYSTEM_LABEL[c.ecosystem],
      share: c[s.key] / c.n,
      fill: s.fill,
      title: `${ECOSYSTEM_LABEL[c.ecosystem]}: ${c[s.key]} of ${c.n} ${s.label}${s.key === "f" ? ` (${PUBLISH_CREDENTIAL[c.ecosystem]})` : ""}`,
    })),
  );
  const share = (k: number, n: number) => `${Math.round((k / n) * 100)}%`;
  const authLabel = (c: MatrixCell) => {
    if (c.availability === "inferred" && c.f === 0 && c.u > 0) {
      return `≥ ${share(c.t, c.n)} trusted · ${share(c.u, c.n)} unknown`;
    }
    const bound = c.availability === "inferred" && c.u > 0 ? "≥ " : "";
    return `${bound}${share(c.t, c.n)} trusted · ${share(c.f, c.n)} credential${c.u ? ` · ${share(c.u, c.n)} unknown` : ""}`;
  };
  const rowH = 38;

  const panel = plot({
    width: 120 + 420 + 340,
    height: rows.length * rowH,
    marginTop: 0,
    marginLeft: 120,
    marginRight: 340,
    marginBottom: 0,
    x: { domain: [0, 1], axis: null },
    y: { domain: rows, padding: 0, axis: null },
    marks: [
      Plot.axisY({ tickSize: 0, tickPadding: 12, fontSize: 12, fill: INK, label: null }),
      Plot.barX(segments, Plot.stackX({ x: "share", y: "row", fill: "fill", title: "title", rx: 3, insetRight: 1, insetLeft: 1, insetTop: (rowH - 18) / 2, insetBottom: (rowH - 18) / 2 })),
      Plot.text(uploads, {
        x: 1,
        y: (c: MatrixCell) => ECOSYSTEM_LABEL[c.ecosystem],
        dx: 12,
        textAnchor: "start",
        fontSize: 11,
        text: authLabel,
      }),
      Plot.text(cells.filter((c) => !uploads.includes(c)), { x: 0, y: (c: MatrixCell) => ECOSYSTEM_LABEL[c.ecosystem], textAnchor: "start", fontSize: 11, fill: INK_2, text: () => "not applicable: the forge account publishes" }),
    ],
  });
  return figure({
    title: "Trusted publishing, and the publishing credential otherwise",
    subtitle: `Latest release, ${LAYER_LABEL[agg.layer]}: the trusted-publishing field read both ways · snapshot ${humanDate(agg.asOf)}`,
    legend: SEG.map((s) => ({ label: s.label, fill: s.fill, outline: s.key === "u" })),
    panels: [panel],
    notes: [
      "Maven Central has no trusted publishing, so every upload uses an account credential. PyPI and RubyGems show trusted publishing only through",
      "an attestation (RubyGems also on the version page), so their other uploads stay unknown. No response shows which kind of credential was used.",
    ],
  });
}

const QUARTILES = [0, 0.25, 0.5, 0.75, 1];

/**
 * How often the containment tools were used: per ecosystem and mechanism, the share of
 * sampled packages that withdrew at least one version in the window. One bar per row on an
 * auto-scaled percentage axis; registries that expose no withdrawals get a text row saying why.
 */
export function withdrawalsSvg(agg: Aggregate): string {
  const cells = agg.withdrawals ?? [];
  type Row = { label: string; cell?: (typeof cells)[number]; blind?: string };
  const rows: Row[] = present(agg).flatMap((e): Row[] => {
    const mine = cells.filter((c) => c.ecosystem === e);
    return mine.length
      ? mine.map((c) => ({ label: `${ECOSYSTEM_LABEL[e]} · ${WITHDRAWAL_LABEL[c.kind]}`, cell: c }))
      : [{ label: ECOSYSTEM_LABEL[e], blind: WITHDRAWAL_BLIND[e] ?? "no withdrawal data" }];
  });
  const bars = rows.filter((r) => r.cell);
  const rowH = 34;
  const shareOf = (r: Row) => (r.cell!.packages ? r.cell!.packagesWithdrawing / r.cell!.packages : 0);
  const { max: maxDomain, ticks } = niceScale(Math.max(0, ...bars.map(shareOf)), 0.25);
  const detail = (r: Row) => {
    const c = r.cell!;
    const versions = c.versionsInWindow ? ` · ${pctSmall(c.withdrawnVersions / c.versionsInWindow)} of ${c.versionsInWindow} versions` : "";
    return `(${c.packagesWithdrawing}/${c.packages}) · ${c.withdrawnVersions} versions${versions}`;
  };

  const panel = plot({
    width: 236 + 320 + 300,
    height: 24 + rows.length * rowH,
    marginTop: 24,
    marginLeft: 236,
    marginRight: 300,
    marginBottom: 0,
    x: { domain: [0, maxDomain], axis: null },
    y: { domain: rows.map((r) => r.label), padding: 0, axis: null },
    marks: [
      Plot.axisX({ anchor: "top", ticks, tickFormat: (d: number) => `${Math.round(d * 100)}%`, tickSize: 0, fontSize: 10, fill: MUTED, label: null }),
      Plot.axisY({ tickSize: 0, tickPadding: 12, fontSize: 12, fill: INK, label: null }),
      // Gridlines only behind bar rows, so they never cross a text row.
      Plot.ruleX(bars.flatMap((r) => ticks.map((p) => ({ x: p, y: r.label }))), { x: "x", y: "y", stroke: GRID }),
      ...shareBars(bars, { y: (r) => r.label, share: shareOf, title: (r) => `${r.label}: ${r.cell!.packagesWithdrawing} of ${r.cell!.packages} packages, ${r.cell!.withdrawnVersions} versions`, rowH, max: maxDomain }),
      Plot.text(bars, { x: maxDomain, y: "label", dx: 12, textAnchor: "start", fontSize: 11, text: (r: Row) => `${pctText(shareOf(r))} ${detail(r)}` }),
      Plot.text(rows.filter((r) => r.blind), { x: 0, y: "label", textAnchor: "start", fontSize: 11, fill: INK_2, text: "blind" }),
    ],
  });
  return figure({
    title: "Withdrawn versions: how often containment is used",
    subtitle: `Share of sampled packages that withdrew at least one version published since ${humanDate(agg.withdrawalWindowStart ?? agg.asOf, true)} (${LAYER_LABEL[agg.layer]}) · snapshot ${humanDate(agg.asOf)}`,
    panels: [panel],
    notes: ["Go retractions are undated, so they are counted over each module's whole history. Deprecation only warns; the version still installs."],
  });
}

/**
 * Known vulnerabilities, for two different releases of each package. Left: the latest release
 * at the snapshot. Right: the release a default install chose at the end of the first quarter,
 * checked twice, against advisories published by then and by the snapshot; the gap is what
 * was installed before anyone knew. Both panels share one zoomed scale so rates remain directly comparable.
 */
export function advisoriesSvg(agg: Aggregate): string {
  const adv = agg.advisories;
  const first = agg.quarters[0];
  const [year, q] = first ? first.split("Q") : ["", ""];
  const thenMonth = first ? humanMonth(`${year}-${String(Number(q) * 3).padStart(2, "0")}`) : "–";
  const nowMonth = humanMonth(agg.asOf.slice(0, 7));
  const rows = adv.exposure.filter((c) => c.checked > 0);
  const labels = rows.map((c) => ECOSYSTEM_LABEL[c.ecosystem]);
  const rowH = 34;
  const top = 80;
  type Row = (typeof rows)[number];
  const share = (c: Row) => c.affected / c.checked;

  type Point = { label: string; then: number; now: number; p: (typeof adv.series)[number] };
  const points: Point[] = adv.series
    .filter((p) => p.quarter === first && p.n > 0)
    .map((p) => ({ label: ECOSYSTEM_LABEL[p.ecosystem], then: p.knownThen / p.n, now: p.knownNow / p.n, p }))
    .filter((d) => labels.includes(d.label));

  const peak = Math.max(0, ...rows.map(share), ...points.flatMap((p) => [p.then, p.now]));
  const { max: maxDomain, ticks } = niceScale(peak, 0.1);
  const fmtTick = (d: number) => `${Math.round(d * 100)}%`;

  const header = (title: string, sub: string) => [
    Plot.text([title], { frameAnchor: "top-left", dy: -66, fontSize: 12, fontWeight: 600, fill: INK }),
    Plot.text([sub], { frameAnchor: "top-left", dy: -51, fontSize: 11, fill: INK_2 }),
  ];

  const left = plot({
    width: 120 + 220 + 250,
    height: top + rows.length * rowH,
    marginTop: top,
    marginLeft: 120,
    marginRight: 250,
    marginBottom: 0,
    x: { domain: [0, maxDomain], axis: null },
    y: { domain: labels, padding: 0, axis: null },
    marks: [
      ...header(`Latest release, ${nowMonth}`, "share of packages with a known vulnerability"),
      Plot.axisX({ anchor: "top", ticks, tickFormat: fmtTick, tickSize: 0, fontSize: 10, fill: MUTED, label: null }),
      Plot.axisY({ tickSize: 0, tickPadding: 12, fontSize: 12, fill: INK, label: null }),
      ...shareBars(rows, {
        y: (c) => ECOSYSTEM_LABEL[c.ecosystem],
        share,
        title: (c) => `${ECOSYSTEM_LABEL[c.ecosystem]}: ${c.affected} of ${c.checked} latest releases (${nowMonth}) have a known vulnerability (${c.vulnerabilities} vulnerabilities, ${c.malicious} malware reports)`,
        rowH,
        max: maxDomain,
      }),
      Plot.text(rows, {
        x: maxDomain,
        y: (c: Row) => ECOSYSTEM_LABEL[c.ecosystem],
        dx: 12,
        textAnchor: "start",
        fontSize: 11,
        text: (c: Row) => `${pctText(share(c))} (${c.affected}/${c.checked}) · ${c.vulnerabilities} ${c.vulnerabilities === 1 ? "vulnerability" : "vulnerabilities"}${c.malicious ? ` · ${c.malicious} malware` : ""}`,
      }),
    ],
  });

  const tip = (d: Point) =>
    `${d.label}, release installed at the end of ${first} (${thenMonth}): ${d.p.knownThen} of ${d.p.n} had a known vulnerability in ${thenMonth}, ${d.p.knownNow} have one in ${nowMonth}`;
  const legendDot = (dx: number, fill: string, text: string) => [
    Plot.dot([null], { frameAnchor: "top-left", dx: dx + 5, dy: -33, r: 5, fill, stroke: SURFACE, strokeWidth: 2 }),
    Plot.text([text], { frameAnchor: "top-left", dx: dx + 14, dy: -33, fontSize: 11, fill: INK_2, textAnchor: "start", lineAnchor: "middle" }),
  ];
  const right = plot({
    width: 24 + 220 + 170,
    height: top + rows.length * rowH,
    marginTop: top,
    marginLeft: 24,
    marginRight: 170,
    marginBottom: 0,
    x: { domain: [0, maxDomain], axis: null },
    // No bar mark here, so without an explicit band scale Plot would infer a point scale and the rows would not line up with the left panel.
    y: { type: "band", domain: labels, padding: 0, axis: null },
    marks: [
      ...header(`Release installed at the end of ${first} (${thenMonth})`, "share of packages with a known vulnerability"),
      ...legendDot(0, RAMP[3]!, `known in ${thenMonth}`),
      ...legendDot(130, RAMP[10]!, `known in ${nowMonth}`),
      Plot.axisX({ anchor: "top", ticks, tickFormat: fmtTick, tickSize: 0, fontSize: 10, fill: MUTED, label: null }),
      Plot.ruleX(labels.flatMap((y) => ticks.map((x) => ({ x, y }))), { x: "x", y: "y", stroke: GRID }),
      Plot.link(points, { x1: "then", x2: "now", y1: "label", y2: "label", stroke: RAMP[6], strokeWidth: 2 }),
      Plot.dot(points, { x: "then", y: "label", r: 5, fill: RAMP[3], stroke: SURFACE, strokeWidth: 2, title: tip }),
      Plot.dot(points, { x: "now", y: "label", r: 5, fill: RAMP[10], stroke: SURFACE, strokeWidth: 2, title: tip }),
      Plot.text(points, { x: maxDomain, y: "label", dx: 12, textAnchor: "start", fontSize: 11, text: (d: Point) => `${pctText(d.then)} then → ${pctText(d.now)} now` }),
    ],
  });

  const malware = adv.malicious.length;
  return figure({
    title: "Known vulnerabilities in sampled releases (OSV)",
    subtitle: `Two different releases of each package: the latest one today, and the one a default install chose at the end of ${first} (${LAYER_LABEL[agg.layer]}) · snapshot ${humanDate(agg.asOf)}`,
    panels: [left, { ...right, x: left.width }],
    notes: [
      `Left: the version you would install now. Right: the version installed in ${thenMonth}, checked against advisories published by ${thenMonth} (light) and by ${nowMonth} (dark). Axis scaled to 0–${Math.round(maxDomain * 100)}%.`,
      `A low left bar beside a long right line means the vulnerabilities were found after ${thenMonth} and fixed in newer releases: installs never upgraded since are exposed.`,
      `A vulnerability listed by several databases counts once; withdrawn advisories are left out. OSV queried ${adv.queriedFrom ? humanDate(adv.queriedFrom, true) : "–"}.`,
      `${malware} sampled or withdrawn release${malware === 1 ? " carries" : "s carry"} a malware report; advisories.md lists each, with the hours from release to report.`,
    ],
  });
}

// ---------------------------------------------------------------------------------------
// Adoption over time

/** Ecosystems whose availability for this signal yields a measurable series. */
export function measurable(agg: Aggregate, signal: ReportSignalId): EcosystemId[] {
  return ECOSYSTEMS.filter((e) => {
    const c = agg.matrix.find((m) => m.ecosystem === e && m.signal === signal);
    return c && (c.availability === "observable" || c.availability === "inferred");
  });
}

const ADOPTION_NOTES: Partial<Record<ReportSignalId, (ecosystems: EcosystemId[]) => string[]>> = {
  identity_publish: (ecosystems) => [
    "npm and crates.io show trusted publishing per release; PyPI and RubyGems only through an attestation (RubyGems also on the",
    "version page), so their other uploads are unknown and the line is a lower bound. Maven Central has none; on Go and Packagist",
    "the forge account publishes.",
    ...(ecosystems.includes("pypi") ? ["PyPI's line is its Signed line: both read the PEP 740 attestation."] : []),
  ],
  signed_claim: () => [
    "A signature exists, whatever its content names: Sigstore attestations (npm, PyPI, RubyGems, Maven) and Maven's mandatory PGP .asc",
    "(present, not verified). RubyGems without an attestation is unknown: legacy gem-cert signatures are not exposed.",
  ],
  source_named: () => ["The signed content (Sigstore certificate, or npm's SLSA statement) names repository and commit."],
};

interface EndLabel extends SeriesPoint {
  labelY: number;
  bound: string;
  tag?: string | undefined;
}

const ADOPTION_TAG_FULL: Partial<Record<`${EcosystemId}/${ReportSignalId}`, string>> = {
  "maven/signed_claim": "mandatory PGP",
};

const ADOPTION_TAG_COMPACT: Partial<Record<`${EcosystemId}/${ReportSignalId}`, string>> = {
  "maven/signed_claim": "PGP",
};

/** Draw thin leader lines connecting displaced end labels back to their Latest point. */
function adoptionLeaders(labels: readonly EndLabel[]): Plot.RenderFunction {
  return (_index, scales) => {
    const x = scales.x!;
    const y = scales.y!;
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    for (const d of labels) {
      const lx = x("Latest");
      const y1 = y(d.pct!);
      const y2 = y(d.labelY);
      if (lx == null || y1 == null || y2 == null || Math.abs(y2 - y1) < 3) continue;
      g.appendChild(svgEl("path", { d: `M${lx + 4},${y1} L${lx + 10},${y2}`, stroke: SERIES[d.ecosystem], "stroke-width": 1.25, fill: "none" }));
    }
    return g as never;
  };
}

/**
 * Builds one adoption-over-time Plot panel, appending the snapshot's `Latest` point from
 * `agg.matrix`, dashing any duplicate overlapping trajectories, and nudging colliding end
 * labels apart so every ecosystem stays labeled.
 */
function adoptionPanel(
  agg: Aggregate,
  signal: ReportSignalId,
  opts: { width: number; height: number; marginTop: number; marginLeft: number; marginRight: number; compact?: boolean },
): { panel: Panel; ecosystems: EcosystemId[]; inferred: EcosystemId[] } {
  const ecosystems = measurable(agg, signal);
  const inferred = ecosystems.filter((e) => agg.matrix.find((c) => c.ecosystem === e && c.signal === signal)?.availability === "inferred");
  const qs = [...agg.quarters, "Latest"];
  const points: SeriesPoint[] = [
    ...agg.series.filter((s) => s.signal === signal && ecosystems.includes(s.ecosystem) && s.pct != null && agg.quarters.includes(s.quarter)),
  ];
  for (const e of ecosystems) {
    const m = agg.matrix.find((c) => c.ecosystem === e && c.signal === signal);
    if (m && m.pct != null) {
      points.push({ quarter: "Latest", ecosystem: e, signal, n: m.n, t: m.t, f: m.f, u: m.u, pct: m.pct, pctKnown: m.pctKnown, lo: m.lo, hi: m.hi });
    }
  }

  // Detect identical overlapping series (e.g. 100% npm/Go or 0% PyPI/RubyGems/Maven) and dash duplicates.
  const bySignature = new Map<string, number>();
  const dashGroup = new Map<EcosystemId, number>();
  for (const e of ecosystems) {
    const sigKey = points
      .filter((p) => p.ecosystem === e)
      .sort((a, b) => qs.indexOf(a.quarter) - qs.indexOf(b.quarter))
      .map((p) => `${p.quarter}:${p.pct!.toFixed(4)}`)
      .join(",");
    const idx = bySignature.get(sigKey) ?? 0;
    bySignature.set(sigKey, idx + 1);
    dashGroup.set(e, idx);
  }
  const maxDup = Math.max(0, ...dashGroup.values());
  const dashStyles = [undefined, "6 4", "2 4", "8 3 2 3"] as const;

  const lasts = ecosystems.flatMap((e) =>
    points.filter((p) => p.ecosystem === e).sort((a, b) => qs.indexOf(a.quarter) - qs.indexOf(b.quarter)).slice(-1),
  );
  const sorted = [...lasts].sort((a, b) => b.pct! - a.pct! || ECOSYSTEMS.indexOf(a.ecosystem) - ECOSYSTEMS.indexOf(b.ecosystem));
  const minGap = 13;
  const ys = sorted.map((d) => (1 - d.pct!) * opts.height);
  for (let i = 1; i < ys.length; i++) {
    if (ys[i]! - ys[i - 1]! < minGap) ys[i] = ys[i - 1]! + minGap;
  }
  if (ys.length && ys.at(-1)! > opts.height) {
    ys[ys.length - 1] = opts.height;
    for (let i = ys.length - 2; i >= 0; i--) {
      if (ys[i + 1]! - ys[i]! < minGap) ys[i] = ys[i + 1]! - minGap;
    }
  }
  const tags = opts.compact ? ADOPTION_TAG_COMPACT : ADOPTION_TAG_FULL;
  const endLabels: EndLabel[] = sorted.map((d, i) => ({
    ...d,
    labelY: 1 - ys[i]! / opts.height,
    bound: inferred.includes(d.ecosystem) && d.u > 0 ? "≥ " : "",
    tag: tags[`${d.ecosystem}/${signal}`],
  }));

  const ticks = opts.compact
    ? [qs[0], qs[Math.floor((qs.length - 1) / 2)], "Latest"].filter((q, i, a): q is string => Boolean(q) && a.indexOf(q) === i)
    : qs.filter((_, i) => (qs.length > 8 ? i % 2 === 0 && i !== qs.length - 2 : true) || i === qs.length - 1);

  const lineMarks: Plot.Markish[] = [];
  for (let g = 0; g <= maxDup; g++) {
    const groupPts = points.filter((p) => dashGroup.get(p.ecosystem) === g);
    if (groupPts.length === 0) continue;
    const dash = dashStyles[Math.min(g, dashStyles.length - 1)];
    lineMarks.push(
      Plot.line(groupPts, {
        x: "quarter",
        y: "pct",
        stroke: "ecosystem",
        strokeWidth: 2,
        strokeLinejoin: "round",
        strokeLinecap: "round",
        ...(dash ? { strokeDasharray: dash } : {}),
      }),
    );
  }

  const panel = plot({
    width: opts.width,
    height: opts.marginTop + opts.height + 28,
    marginTop: opts.marginTop,
    marginLeft: opts.marginLeft,
    marginRight: opts.marginRight,
    marginBottom: 28,
    x: { type: "point", domain: qs, padding: 0, axis: null },
    y: { domain: [0, 1], axis: null },
    color: { domain: ECOSYSTEMS, range: ECOSYSTEMS.map((e) => SERIES[e]) },
    marks: [
      Plot.gridY(QUARTILES, { stroke: GRID, strokeOpacity: 1 }),
      agg.quarters.length ? Plot.ruleX(["Latest"], { stroke: OUTLINE, strokeDasharray: "3 3" }) : null,
      Plot.axisY({ ticks: QUARTILES, tickFormat: "%", tickSize: 0, tickPadding: 8, fontSize: 10, fill: MUTED, label: null }),
      Plot.axisX({ ticks, tickSize: 0, tickPadding: 8, fontSize: 10, fill: MUTED, label: null }),
      opts.compact
        ? Plot.text([SIGNAL_LABEL[signal]], { frameAnchor: "top-left", dy: -16, fontSize: 12, fontWeight: 600, fill: INK })
        : null,
      ecosystems.length === 0 ? Plot.text(["No ecosystem exposes this signal"], { frameAnchor: "middle", fontSize: 12, fill: INK_2 }) : null,
      ...lineMarks,
      Plot.dot(points, {
        x: "quarter",
        y: "pct",
        r: 8,
        fill: "transparent",
        title: (p: SeriesPoint) => `${ECOSYSTEM_LABEL[p.ecosystem]} ${p.quarter}: ${pctText(p.pct)} (${p.t}/${p.n}; ${p.u} unknown)`,
      }),
      Plot.dot(lasts, { x: "quarter", y: "pct", r: 4, fill: "ecosystem", stroke: SURFACE, strokeWidth: 2 }),
      adoptionLeaders(endLabels),
      Plot.text(endLabels, {
        x: "quarter",
        y: "labelY",
        dx: 12,
        textAnchor: "start",
        fontSize: opts.compact ? 10.5 : 11,
        fill: INK,
        text: (p: EndLabel) => `${ECOSYSTEM_LABEL[p.ecosystem]} ${p.bound}${pctText(p.pct)}${p.tag ? ` (${p.tag})` : ""}`,
      }),
    ],
  });

  return { panel, ecosystems, inferred };
}

export function adoptionSvg(agg: Aggregate, signal: ReportSignalId): string {
  const { panel, ecosystems, inferred } = adoptionPanel(agg, signal, {
    width: 790,
    height: 260,
    marginTop: 14,
    marginLeft: 48,
    marginRight: 215,
  });
  const notes = [
    ...(inferred.length ? ["(≥) inferred signal: unknowns count as not adopted, so the line is a lower bound."] : []),
    ...(ADOPTION_NOTES[signal]?.(ecosystems) ?? []),
  ];
  return figure({
    title: `${SIGNAL_LABEL[signal]}: adoption by quarter`,
    subtitle: `Share of sampled packages whose installable release at quarter end (and latest at snapshot) carried the signal (${LAYER_LABEL[agg.layer]})`,
    legend: ecosystems.map((e) => ({ label: `${ECOSYSTEM_LABEL[e]}${inferred.includes(e) ? " (≥)" : ""}`, fill: SERIES[e], line: true })),
    panels: [panel],
    notes,
  });
}

/** Adoption over time for the census dimensions: trusted publishing, signed, source named. */
export function adoptionOverviewSvg(agg: Aggregate): string {
  const signals = MATRIX_SIGNALS;
  const built = signals.map((s) =>
    adoptionPanel(agg, s, { width: 410, height: 220, marginTop: 28, marginLeft: 44, marginRight: 152, compact: true }),
  );
  const allEcos = ECOSYSTEMS.filter((e) => built.some((b) => b.ecosystems.includes(e)));
  const inferred = allEcos.filter((e) => built.some((b) => b.inferred.includes(e)));
  const panels = built.map((b, i) => ({ ...b.panel, x: i * 420 }));
  return figure({
    title: "Trust-mechanism adoption over time",
    subtitle: `Quarterly adoption through the latest snapshot release (${LAYER_LABEL[agg.layer]}) · snapshot ${humanDate(agg.asOf)}`,
    legend: allEcos.map((e) => ({ label: `${ECOSYSTEM_LABEL[e]}${inferred.includes(e) ? " (≥)" : ""}`, fill: SERIES[e], line: true })),
    panels,
    notes: [
      "(≥) inferred signal: unknowns count as not adopted, so the line is a lower bound. Dashed vertical line marks the latest release at snapshot.",
      "PyPI's trusted-publishing and signed lines read one mechanism: its trusted publishing is inferred from the PEP 740 attestation.",
      "Quarter: the newest stable release published by the quarter's end that the registry still lists (yanked excluded).",
    ],
  });
}

// ---------------------------------------------------------------------------------------
// Threat coverage

const COVERAGE_STYLE: Record<CoverageLevel, { fill: string; ink: string }> = {
  enforced: { fill: RAMP[9]!, ink: "#ffffff" },
  partial: { fill: RAMP[5]!, ink: INK },
  "opt-in": { fill: RAMP[1]!, ink: INK },
  none: { fill: NEUTRAL, ink: INK_2 },
  "n/a": { fill: HATCH_FILL, ink: INK_2 },
};

/** The counts behind a measured mechanism: a matrix cell, or the package-level token lockout. */
export function measuredCell(agg: Aggregate | null, ecosystem: EcosystemId, signal: MeasuredId): (Pick<MatrixCell, "n" | "t" | "u" | "pct"> & { lowerBound: boolean }) | null {
  if (signal === "token_lockout") {
    const c = agg?.tokenLockout.find((x) => x.ecosystem === ecosystem);
    return c ? { ...c, lowerBound: c.u > 0 } : null;
  }
  const c = agg?.matrix.find((m) => m.ecosystem === ecosystem && m.signal === signal);
  return c ? { ...c, lowerBound: c.availability === "inferred" && c.u > 0 } : null;
}

/** A measured share as "39%", with "≥" for an inferred lower bound; "–" without data. */
export function shareText(agg: Aggregate | null, ecosystem: EcosystemId, signal: MeasuredId): string {
  const c = measuredCell(agg, ecosystem, signal);
  if (!c || c.n === 0 || c.pct == null) return "–";
  return `${c.lowerBound ? "≥" : ""}${pctText(c.pct)}`;
}

/**
 * The threat coverage matrix: ecosystem × attacker entry point (the paper's Figure 1), each cell
 * the strongest level of the mechanisms that address it, who has to act for an opt-in one, and
 * the measured adoption of a per-package mechanism (top · random).
 */
export function coverageSvg(top: Aggregate, random: Aggregate | null): string {
  const ecosystems = present(top);
  const columns: GridColumn[] = THREATS.map((t) => ({ id: t.id, label: `(${t.id}) ${t.short}`, question: t.label }));
  const cells: GridCell[] = ecosystems.flatMap((e) =>
    THREATS.map((t) => {
      const c = coverageOf(e, t.id);
      const level = cellLevel(c);
      const actors = cellActors(c);
      const strongest = c.mechanisms.filter((m) => m.level === level);
      // An enforced cell shows only its enforced mechanism's share, so an opt-in check's never reads as enforced.
      const measured = strongest.find((m) => m.measured) ?? (level === "opt-in" ? c.mechanisms.find((m) => m.measured) : undefined);
      const sub = level === "opt-in" ? actors.join(" · ") : strongest[0]?.short ?? (c.unsourced ? "unsourced" : level === "n/a" && /construction/.test(c.note ?? "") ? "by construction" : null);
      const shares = measured?.measured ? `${shareText(top, e, measured.measured)}${random ? ` · ${shareText(random, e, measured.measured)}` : ""}` : null;
      const share = shares && measured!.short !== sub ? `${measured!.short} ${shares}` : shares;
      const detail = level === "opt-in" ? share ?? strongest[0]?.short ?? null : share;
      const mechanisms = c.mechanisms
        .map((m) => `${m.name}: ${levelText(m.level, m.actors)}${m.measured ? ` (top ${shareText(top, e, m.measured)}${random ? `, random ${shareText(random, e, m.measured)}` : ""})` : ""}`)
        .join("; ");
      return {
        column: t.id,
        row: ECOSYSTEM_LABEL[e],
        ...COVERAGE_STYLE[level],
        label: `${level === "partial" ? "partial (registry)" : level}${cellUncertain(c) ? " ?" : ""}`,
        sub,
        detail,
        title: `${ECOSYSTEM_LABEL[e]} · (${t.id}) ${t.label}: ${levelText(level, actors)}${cellUncertain(c) ? " (uncertain)" : ""}. ${mechanisms || c.note || ""}${(c.excluded ?? []).length ? ` Does not count: ${c.excluded!.map((x) => `${x.name} (${x.why})`).join("; ")}.` : ""}${c.unsourced ? ` Unsourced: ${c.unsourced}` : ""}`,
        ...(c.unsourced ? { dashed: true, dashedStroke: UNVERIFIED_STYLE.dashedStroke } : {}),
      };
    }),
  );
  return figure({
    title: "Threat coverage: which mechanisms prevent each attacker entry point",
    subtitle: `Counts only prevention or rejection before install · strongest level per cell · measured shares: latest release, top${random ? " · random" : ""} · snapshot ${humanDate(top.asOf)}`,
    legend: [
      { label: "enforced (on by default)", fill: COVERAGE_STYLE.enforced.fill },
      { label: "partial (registry, always on)", fill: COVERAGE_STYLE.partial.fill },
      { label: "opt-in (who has to act)", fill: COVERAGE_STYLE["opt-in"].fill },
      { label: "none", fill: NEUTRAL, outline: true },
      { label: "n/a (no such entry point)", fill: HATCH_FILL, outline: true },
      { label: "unsourced", fill: SURFACE, dashed: true, dashedStroke: UNVERIFIED_STYLE.dashedStroke },
    ],
    panels: [grid({ columns, rows: ecosystems.map((e) => ECOSYSTEM_LABEL[e]), cells, cellW: 156, cellH: 62, colGap: 4, labelSize: 12 })],
    notes: [
      "A cell takes the strongest level among the mechanisms that prevent the attack or let a client reject the release before install; detection afterwards",
      "does not count. ? marks an uncertain cell; dashed cells rest on no curated source. Mechanisms that do not count, and the sources: coverage.md.",
    ],
  });
}

// ---------------------------------------------------------------------------------------
// Top vs. random active packages comparison

const LAYER_SIGNAL_ORDER = MATRIX_COLUMNS.map((c) => c.id as ReportSignalId);

const LAYER_TAG: Partial<Record<`${EcosystemId}/${ReportSignalId}`, string>> = {
  "pypi/identity_publish": "⇄ PEP 740 attestation",
  "npm/identity_publish": "_npmUser.trustedPublisher",
  "crates/identity_publish": "trustpub_data (unsigned)",
  "rubygems/identity_publish": "push log / attestation",
  "pypi/signed_claim": "⇄ PEP 740 attestation",
  "npm/signed_claim": "Sigstore",
  "rubygems/signed_claim": "Sigstore only",
  "maven/signed_claim": "PGP .asc (mandatory)",
  "maven/source_named": "optional bundle",
};

/** Measured packages per platform, as "1000" or, when platforms differ (no-package rows left out), "952–1000". */
function layerN(agg: Aggregate): string {
  const ns = agg.coverage.map((c) => c.sampled - c.notPackages);
  const lo = Math.min(...ns);
  const hi = Math.max(...ns);
  return ns.length === 0 ? "0" : lo === hi ? String(lo) : `${lo}–${hi}`;
}

/**
 * Grouped interval comparison of the top sample against the uniform random sample of active
 * packages, across every measurable signal × ecosystem cell, with 95% Wilson intervals.
 */
export function layersSvg(top: Aggregate, random: Aggregate): string {
  const randomCells = new Map(random.matrix.map((c) => [`${c.ecosystem}/${c.signal}`, c]));
  const measurableCells = top.matrix
    .filter((c) => isMatrixSignal(c.signal) && (c.availability === "observable" || c.availability === "inferred") && randomCells.has(`${c.ecosystem}/${c.signal}`))
    .sort((a, b) => LAYER_SIGNAL_ORDER.indexOf(a.signal) - LAYER_SIGNAL_ORDER.indexOf(b.signal) || ECOSYSTEMS.indexOf(a.ecosystem) - ECOSYSTEMS.indexOf(b.ecosystem));

  const signalOrder = [...new Set(measurableCells.map((c) => c.signal))];
  type Row = {
    label: string;
    signal: ReportSignalId;
    band: number;
    topPct: number;
    topLo: number;
    topHi: number;
    randomPct: number;
    randomLo: number;
    randomHi: number;
    summary: string;
    title: string;
  };
  const rows: Row[] = measurableCells.flatMap((c) => {
    const r = randomCells.get(`${c.ecosystem}/${c.signal}`);
    if (!r || c.pct == null || r.pct == null || c.lo == null || c.hi == null || r.lo == null || r.hi == null) return [];
    const tBound = c.availability === "inferred" && c.u > 0 ? "≥ " : "";
    const rBound = r.availability === "inferred" && r.u > 0 ? "≥ " : "";
    const eco = ECOSYSTEM_LABEL[c.ecosystem];
    const sig = SIGNAL_LABEL[c.signal];
    const tag = LAYER_TAG[`${c.ecosystem}/${c.signal}`];
    return [
      {
        label: `${sig} · ${eco}`,
        signal: c.signal,
        band: signalOrder.indexOf(c.signal) % 2,
        topPct: c.pct,
        topLo: c.lo,
        topHi: c.hi,
        randomPct: r.pct,
        randomLo: r.lo,
        randomHi: r.hi,
        summary: `top ${tBound}${pctText(c.pct)} vs. random ${rBound}${pctText(r.pct)}${tag ? ` · ${tag}` : ""}`,
        title: `${sig} · ${eco} — Top: ${tBound}${pctText(c.pct)} (${c.t}/${c.n}, 95% CI ${pctText(c.lo)}–${pctText(c.hi)}) · Random: ${rBound}${pctText(r.pct)} (${r.t}/${r.n}, 95% CI ${pctText(r.lo)}–${pctText(r.hi)})${tag ? ` · ${tag}` : ""}`,
      },
    ];
  });

  const TOP_COLOR = RAMP[10]!;
  const RANDOM_COLOR = "#eb6834";
  const rowH = 26;
  const topN = layerN(top);
  const randomN = layerN(random);

  const panel = plot({
    width: 256 + 340 + 335,
    height: 24 + rows.length * rowH,
    marginTop: 24,
    marginLeft: 256,
    marginRight: 335,
    marginBottom: 0,
    x: { domain: [0, 1], axis: null },
    y: { type: "band", domain: rows.map((r) => r.label), padding: 0, axis: null },
    marks: [
      Plot.barX(rows.filter((r) => r.band === 1), { x1: 0, x2: 1, y: "label", fill: "#f4f3ef" }),
      Plot.axisX({ anchor: "top", ticks: QUARTILES, tickFormat: "%", tickSize: 0, fontSize: 10, fill: MUTED, label: null }),
      Plot.axisY({ tickSize: 0, tickPadding: 10, fontSize: 11, fill: INK, label: null }),
      Plot.ruleX(rows.flatMap((r) => QUARTILES.map((x) => ({ x, y: r.label }))), { x: "x", y: "y", stroke: GRID }),
      Plot.link(rows, { x1: "randomPct", x2: "topPct", y1: "label", y2: "label", stroke: OUTLINE, strokeWidth: 2 }),
      Plot.link(rows, { x1: "topLo", x2: "topHi", y1: "label", y2: "label", dy: -3, stroke: TOP_COLOR, strokeWidth: 2.5 }),
      Plot.link(rows, { x1: "randomLo", x2: "randomHi", y1: "label", y2: "label", dy: 3, stroke: RANDOM_COLOR, strokeWidth: 2.5 }),
      Plot.dot(rows, { x: "topPct", y: "label", dy: -3, r: 4, fill: TOP_COLOR, stroke: SURFACE, strokeWidth: 1.5, title: "title" }),
      Plot.dot(rows, { x: "randomPct", y: "label", dy: 3, r: 4, fill: RANDOM_COLOR, stroke: SURFACE, strokeWidth: 1.5, title: "title" }),
      Plot.text(rows, { x: 1, y: "label", dx: 12, textAnchor: "start", fontSize: 10.5, fill: INK, text: "summary", title: "title" }),
    ],
  });

  return figure({
    title: "Top packages vs. random active packages, latest release",
    subtitle: `Share of sampled packages with each signal (top n = ${topN}, random n = ${randomN} per platform) · snapshot ${humanDate(top.asOf)}`,
    legend: [
      { label: `top packages (n=${topN})`, fill: TOP_COLOR },
      { label: `random active packages (n=${randomN})`, fill: RANDOM_COLOR },
    ],
    panels: [panel],
    notes: [
      "Whiskers show 95% Wilson intervals; ≥ marks an inferred lower bound; ⇄ marks rows read from the same mechanism as another row of the platform.",
      "Signed counts signed and source named together; Maven's signed is the mandatory PGP .asc (present, not verified).",
    ],
  });
}

// ---------------------------------------------------------------------------------------
// Signed claim strength and trust downgrades (the paper's census dimensions 2 and 3)

const CLAIM_SEGMENTS = [
  { key: "sourceNamed", label: "source named", fill: RAMP[10]! },
  { key: "signed", label: "signed, no source named", fill: RAMP[3]! },
  { key: "none", label: "none", fill: NEUTRAL },
  { key: "unknown", label: "unknown", fill: HATCH_FILL },
] as const;

/**
 * The claim ladder of the latest release, one stacked bar per platform and sample: source named,
 * signed without a source, none, unknown. Platforms without a signing mechanism get a text row.
 */
export function claimsSvg(top: Aggregate, random: Aggregate | null): string {
  const aggs = [top, random].filter((a): a is Aggregate => a != null);
  const ecosystems = present(top);
  type Seg = { row: string; share: number; fill: string; title: string };
  const rows = ecosystems.flatMap((e) => aggs.map((a) => `${ECOSYSTEM_LABEL[e]} · ${a.layer}`));
  const segments: Seg[] = [];
  const labels: Array<{ row: string; text: string }> = [];
  for (const e of ecosystems) {
    for (const a of aggs) {
      const row = `${ECOSYSTEM_LABEL[e]} · ${a.layer}`;
      const c = a.claims.find((x) => x.ecosystem === e);
      if (!c) {
        labels.push({ row, text: "no signing mechanism" });
        continue;
      }
      const n = c.none + c.signed + c.sourceNamed + c.unknown;
      for (const seg of CLAIM_SEGMENTS) {
        const k = c[seg.key];
        if (k > 0) segments.push({ row, share: k / n, fill: seg.fill, title: `${row}: ${k} of ${n} ${seg.label}` });
      }
      const bound = c.unknown > 0 ? "≥ " : "";
      labels.push({ row, text: `${bound}${pctText((c.signed + c.sourceNamed) / n)} signed · ${bound}${pctText(c.sourceNamed / n)} source named (n=${n})` });
    }
  }
  const rowH = 24;
  const panel = plot({
    width: 170 + 400 + 380,
    height: 20 + rows.length * rowH,
    marginTop: 20,
    marginLeft: 170,
    marginRight: 380,
    marginBottom: 0,
    x: { domain: [0, 1], axis: null },
    y: { domain: rows, padding: 0, axis: null },
    marks: [
      Plot.axisX({ anchor: "top", ticks: QUARTILES, tickFormat: "%", tickSize: 0, fontSize: 10, fill: MUTED, label: null }),
      Plot.axisY({ tickSize: 0, tickPadding: 10, fontSize: 11, fill: INK, label: null }),
      Plot.barX(segments, Plot.stackX({ x: "share", y: "row", fill: "fill", title: "title", insetTop: 4, insetBottom: 4, insetRight: 0.5 })),
      Plot.text(labels.filter((l) => l.text !== "no signing mechanism"), { x: 1, y: "row", dx: 10, textAnchor: "start", fontSize: 10.5, fill: INK, text: "text" }),
      Plot.text(labels.filter((l) => l.text === "no signing mechanism"), { x: 0, y: "row", textAnchor: "start", fontSize: 10.5, fill: INK_2, text: "text" }),
    ],
  });
  return figure({
    title: "Signed claim strength of the latest release",
    subtitle: `none < signed < source named, top${random ? " and random" : ""} sample · snapshot ${humanDate(top.asOf)}`,
    legend: CLAIM_SEGMENTS.map((s) => ({ label: s.label, fill: s.fill, outline: s.key === "none" || s.key === "unknown" })),
    panels: [panel],
    notes: [
      "Source named: the Sigstore certificate or npm's SLSA statement names repository and commit. Signed: a signature whose content names no source",
      "(Maven's PGP .asc, present but not verified; certificates of PyPI's Google Cloud publishers). RubyGems without an attestation is unknown (≥).",
    ],
  });
}

/** Latest releases below the strongest level of an earlier release, per platform and sample, with 95% intervals. */
export function downgradesSvg(top: Aggregate, random: Aggregate | null): string {
  const aggs = [top, random].filter((a): a is Aggregate => a != null);
  const ecosystems = present(top).filter((e) => aggs.some((a) => a.trustDowngrades.some((d) => d.ecosystem === e)));
  type Row = { row: string; layer: string; pct: number; lo: number; hi: number; text: string; title: string };
  const rows: Row[] = ecosystems.flatMap((e) =>
    aggs.flatMap((a) => {
      const d = a.trustDowngrades.find((x) => x.ecosystem === e);
      if (!d || d.pct == null || d.lo == null || d.hi == null) return [];
      const bound = d.scope === "stored releases" ? "≥ " : "";
      const row = `${ECOSYSTEM_LABEL[e]} · ${a.layer}`;
      return [{ row, layer: a.layer, pct: d.pct, lo: d.lo, hi: d.hi, text: `${bound}${pctSmall(d.pct)} (${d.t}/${d.n}) · ${d.withPriorEvidence} with earlier evidence`, title: `${row}: ${d.t} of ${d.n} latest releases weaker than an earlier one (95% CI ${pctText(d.lo)}–${pctText(d.hi)}); history: ${d.scope}` }];
    }),
  );
  const max = Math.max(0.02, Math.ceil(Math.max(...rows.map((r) => r.hi)) * 100) / 100);
  const ticks = Array.from({ length: Math.round(max * 100) + 1 }, (_, i) => i / 100);
  const TOP_COLOR = RAMP[10]!;
  const RANDOM_COLOR = "#eb6834";
  const rowH = 24;
  const panel = plot({
    width: 170 + 360 + 300,
    height: 20 + rows.length * rowH,
    marginTop: 20,
    marginLeft: 170,
    marginRight: 300,
    marginBottom: 0,
    x: { domain: [0, max], axis: null },
    y: { type: "band", domain: rows.map((r) => r.row), padding: 0, axis: null },
    marks: [
      Plot.axisX({ anchor: "top", ticks, tickFormat: (t: number) => `${Math.round(t * 100)}%`, tickSize: 0, fontSize: 10, fill: MUTED, label: null }),
      Plot.ruleX(ticks, { stroke: GRID }),
      Plot.axisY({ tickSize: 0, tickPadding: 10, fontSize: 11, fill: INK, label: null }),
      Plot.link(rows, { x1: "lo", x2: "hi", y1: "row", y2: "row", stroke: (r: Row) => (r.layer === "top" ? TOP_COLOR : RANDOM_COLOR), strokeWidth: 2.5 }),
      Plot.dot(rows, { x: "pct", y: "row", r: 4, fill: (r: Row) => (r.layer === "top" ? TOP_COLOR : RANDOM_COLOR), stroke: SURFACE, strokeWidth: 1.5, title: "title" }),
      Plot.text(rows, { x: max, y: "row", dx: 10, textAnchor: "start", fontSize: 10.5, fill: INK, text: "text" }),
    ],
  });
  return figure({
    title: "Trust downgrades of the latest release",
    subtitle: `Latest release weaker than an earlier-published one (pnpm no-downgrade, extended ladder) · snapshot ${humanDate(top.asOf)}`,
    legend: [
      { label: "top packages", fill: TOP_COLOR },
      ...(random ? [{ label: "random active packages", fill: RANDOM_COLOR }] : []),
    ],
    panels: [panel],
    notes: [
      "Ladder: none < signed < source named < trusted publisher with source named < staged publish; crates.io's unsigned trusted publishing is its own",
      "level above none. PyPI and RubyGems: lost the attestation. Maven (≥): latest against its quarter anchors only. Go and Packagist: one level, left out.",
    ],
  });
}
