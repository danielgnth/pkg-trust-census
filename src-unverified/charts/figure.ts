/** Rendering Observable Plot panels to SVG strings and laying them out as one figure with a legend. */

import * as Plot from "@observablehq/plot";
import { parseHTML } from "linkedom";
import { FONT, INK, INK_2, MUTED, OUTLINE, SURFACE, esc } from "./style.ts";

const { document } = parseHTML("<!doctype html><html><body></body></html>");
const doc = document as never;
type Rendered = { outerHTML: string; getAttribute(name: string): string | null };


export interface Panel {
  svg: string;
  width: number;
  height: number;
}

export interface Swatch {
  label: string;
  fill: string;
  outline?: boolean;
  outlineColor?: string;
  line?: boolean;
}

export function plot(options: Plot.PlotOptions): Panel {
  const el = Plot.plot({
    document: doc,
    color: { type: "identity" },
    style: { color: INK, background: "transparent", fontFamily: FONT },
    ...options,
  }) as unknown as Rendered;
  return {
    svg: el.outerHTML,
    width: Number(el.getAttribute("width")),
    height: Number(el.getAttribute("height")),
  };
}

function swatchAdvance(label: string, size = 11): number {
  return Math.ceil(38 + label.length * size * 0.56);
}

function textWidth(text: string, size: number, bold = false): number {
  return Math.ceil(text.length * size * (bold ? 0.62 : 0.6));
}

export function swatches(items: Swatch[], x0: number, y: number, size = 11): string {
  let x = x0;
  return items
    .map((s) => {
      const outlineStroke = s.outlineColor ?? OUTLINE;
      const mark = s.line
        ? `<line x1="${x}" y1="${y + 5}" x2="${x + 16}" y2="${y + 5}" stroke="${s.fill}" stroke-width="2" stroke-linecap="round"/>`
        : `<rect x="${x}" y="${y}" width="14" height="10" rx="2" fill="${s.fill}"${s.outline || s.outlineColor ? ` stroke="${outlineStroke}" stroke-width="1.2"` : ""}/>`;
      const text = `<text x="${x + 22}" y="${y + 9}" font-size="${size}" fill="${INK_2}">${esc(s.label)}</text>`;
      x += swatchAdvance(s.label, size);
      return mark + text;
    })
    .join("");
}

export function figure(o: {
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
  const width = Math.max(
    ...o.panels.map((p) => (p.x ?? 0) + p.width),
    32 + textWidth(o.title, 15, true),
    32 + textWidth(o.subtitle, 11),
    lx,
    ...notes.map((n) => 32 + textWidth(n, 10)),
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}" color="${INK}">`,
    `<rect width="${width}" height="${height}" fill="${SURFACE}"/>`,
    `<text x="16" y="24" font-size="15" font-weight="600" fill="${INK}">${esc(o.title)}</text>`,
    `<text x="16" y="42" font-size="11" fill="${INK_2}">${esc(o.subtitle)}</text>`,
    ...legend,
    ...o.panels.map((p) => `<g transform="translate(${p.x ?? 0},${top})">${p.svg}</g>`),
    ...notes.map(
      (n, i) => `<text x="16" y="${top + body + 20 + i * 14}" font-size="10" fill="${MUTED}">${esc(n)}</text>`,
    ),
    `</svg>`,
    "",
  ].join("\n");
}
