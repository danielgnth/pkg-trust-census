/**
 * Every file `aggregate` renders from `aggregate.json` (besides `aggregate.json` itself and
 * `random/draw.json`), in the order they are written. Each file is described where it is defined.
 */

import type { AggregateOutput } from "./context.ts";
import { claimsCsv } from "./claims-csv.ts";
import { matrixCsv } from "./matrix-csv.ts";
import { paperActivity } from "./paper-activity.ts";
import { paperAdoption } from "./paper-adoption.ts";
import { paperAdoptionOverTime } from "./paper-adoption-over-time.ts";
import { paperClaims } from "./paper-claims.ts";
import { paperDowngrades } from "./paper-downgrades.ts";
import { paperEligible } from "./paper-eligible.ts";
import { timeseriesCsv } from "./timeseries-csv.ts";
import { trustDowngradesCsv } from "./trust-downgrades-csv.ts";

export { outputContext, type OutputContext } from "./context.ts";

export const AGGREGATE_OUTPUTS: readonly AggregateOutput[] = [
  // LaTeX pgfplots tables (`paper/`); `paper/adoption.csv` is re-checked by `verify`.
  paperAdoption,
  paperAdoptionOverTime,
  paperClaims,
  paperDowngrades,
  paperEligible,
  paperActivity,
  // Flat tables for inspection.
  matrixCsv,
  timeseriesCsv,
  claimsCsv,
  trustDowngradesCsv,
];
