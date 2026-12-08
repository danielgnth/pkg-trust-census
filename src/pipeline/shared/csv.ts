/**
 * Self-describing CSV result files. Each CSV is declared once with `defineCsv`: its path, what
 * one row is, and an ordered list of `[header, value]` columns. The spec renders rows to an
 * `OutputFile` for `writeOutputs`.
 */

import { stringify } from "csv-stringify/sync";
import type { OutputFile } from "./output.ts";

/**
 * How cells are encoded:
 * - `plain`: csv-stringify defaults (numbers as-is; used by the LaTeX `pgfplots` tables, whose
 *   percentages are already formatted strings).
 * - `fixed4`: non-integer numbers to 4 decimals and booleans as `true` / `false`.
 */
export type CsvFormat = "plain" | "fixed4";

export type CsvColumn<Row> = readonly [header: string, value: (row: Row) => unknown];

export interface CsvSpec<Row> {
  /** Path relative to `data/out/<id>/`. */
  readonly file: string;
  /** What one row is, for readers of the code (and `docs/development.md`). */
  readonly description: string;
  readonly format: CsvFormat;
  readonly columns: readonly CsvColumn<Row>[];
}

export interface Csv<Row> extends CsvSpec<Row> {
  render(rows: readonly Row[]): string;
  output(rows: readonly Row[], file?: string): OutputFile;
}

const FIXED4 = {
  cast: {
    number: (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(4)),
    boolean: (v: boolean) => String(v),
  },
};

export function defineCsv<Row>(spec: CsvSpec<Row>): Csv<Row> {
  const render = (rows: readonly Row[]): string =>
    stringify(
      [spec.columns.map(([header]) => header), ...rows.map((row) => spec.columns.map(([, value]) => value(row)))],
      spec.format === "fixed4" ? FIXED4 : {},
    );
  return { ...spec, render, output: (rows, file = spec.file) => ({ file, body: render(rows) }) };
}
