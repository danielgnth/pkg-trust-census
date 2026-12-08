/** Palette, labels, and text helpers shared by every chart. */

import type { EcosystemId, MatrixSignalId, SampleLayer } from "../../src/types.ts";
import type { Ecosystems } from "../shared.ts";

export const FONT = "system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
export const SURFACE = "#fcfcfb";
export const INK = "#0b0b0b";
export const INK_2 = "#52514e";
export const MUTED = "#8a8984";
export const GRID = "#e6e5e1";
export const NEUTRAL = "#f0efec";
export const OUTLINE = "#c9c8c2";
export const QUARTILES = [0, 0.25, 0.5, 0.75, 1];

export const RAMP = [
  "#cde2fb",
  "#b7d3f6",
  "#9ec5f4",
  "#86b6ef",
  "#6da7ec",
  "#5598e7",
  "#3987e5",
  "#2a78d6",
  "#256abf",
  "#1c5cab",
  "#184f95",
  "#104281",
  "#0d366b",
] as const;

/** Categorical series colours, assigned in `aggregate.json` ecosystem order (`ECOSYSTEMS`). */
export const SERIES = [
  "#2a78d6",
  "#eb6834",
  "#1baf7a",
  "#eda100",
  "#e87ba4",
  "#008300",
  "#4a3aa7",
  "#7a5c2e",
] as const;


/** An ecosystem's series colour: assigned in `aggregate.json` order, cycling past the palette. */
export function colorOf(eco: Ecosystems, id: EcosystemId): string {
  const i = eco.ids.indexOf(id);
  return SERIES[(i < 0 ? 0 : i) % SERIES.length]!;
}

export const SIGNAL_LABEL: Record<MatrixSignalId, string> = {
  trusted_publishing: "Trusted publishing",
  signed: "Signed",
  source_named: "Source named",
};

export const LAYER_LABEL: Record<SampleLayer, string> = {
  top: "top packages",
  random: "random active packages",
};

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const pctText = (p: number | null) => (p == null ? "–" : `${Math.round(p * 100)}%`);
export const pctSmall = (p: number) => (p > 0 && p < 0.005 ? "<1%" : pctText(p));
