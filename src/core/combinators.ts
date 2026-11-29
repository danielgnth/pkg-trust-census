/**
 * Registry-agnostic combinators over `EndpointPort` (pagination, binary-search anchor probing)
 * and pure `SignalPoint` constructors.
 */

import type { z } from "zod";
import type {
  Availability,
  EcosystemId,
  FieldTrace,
  PackageSignalId,
  ReleaseSignalId,
  SignalDetails,
  SignalPoint,
  SignalValue,
} from "../types.ts";
import type {
  DecoderMap,
  EndpointDescriptor,
  EndpointPort,
  PortContext,
  ValidatedResponse,
} from "./endpoint.ts";
import { dedupeTraces, type TrustHistoryResult } from "./stats.ts";
import { quarterBoundaries } from "./versions.ts";

/**
 * Sequentially reads paginated endpoints until `nextParams` returns `null` or `stopWhen` is met.
 */
export async function paginate<
  Params,
  Schema extends z.ZodTypeAny,
  Decoders extends DecoderMap,
>(opts: {
  port: EndpointPort;
  endpoint: EndpointDescriptor<Params, Schema, Decoders>;
  initialParams: Params;
  ctx: PortContext;
  nextParams: (
    page: ValidatedResponse<z.output<Schema>, Decoders>,
    currentParams: Params,
  ) => Params | null;
  stopWhen?: (page: ValidatedResponse<z.output<Schema>, Decoders>) => boolean;
}): Promise<Array<ValidatedResponse<z.output<Schema>, Decoders>>> {
  const pages: Array<ValidatedResponse<z.output<Schema>, Decoders>> = [];
  let params: Params | null = opts.initialParams;
  while (params !== null) {
    const page = await opts.port.read(opts.endpoint, params, opts.ctx);
    pages.push(page);
    if (!page.ok || opts.stopWhen?.(page)) break;
    params = opts.nextParams(page, params);
  }
  return pages;
}

/**
 * Binary-searches release dates over an oldest-first ordered list of stable versions for
 * each completed quarter boundary up to `asOf`.
 *
 * Preserves exact `(lo + hi) >> 1` midpoint probing so cached responses replay without misses.
 */
export async function binarySearchAnchors(
  orderedOldestFirst: readonly string[],
  dateOf: (version: string) => Promise<string | null>,
  asOf: Date,
): Promise<Map<string, string | null>> {
  const memo = new Map<number, Promise<number>>();
  const probed = new Map<string, string | null>();

  const timeAt = (i: number): Promise<number> => {
    let p = memo.get(i);
    if (!p) {
      p = dateOf(orderedOldestFirst[i]!).then((d) => {
        probed.set(orderedOldestFirst[i]!, d);
        const t = d ? Date.parse(d) : NaN;
        return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
      });
      memo.set(i, p);
    }
    return p;
  };

  if (orderedOldestFirst.length === 0) return probed;
  await timeAt(orderedOldestFirst.length - 1);

  await Promise.all(
    quarterBoundaries(asOf).map(async ({ at }) => {
      const cutoff = at.getTime();
      let lo = 0;
      let hi = orderedOldestFirst.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if ((await timeAt(mid)) <= cutoff) lo = mid + 1;
        else hi = mid - 1;
      }
    }),
  );

  return new Map(
    orderedOldestFirst.filter((v) => probed.has(v)).map((v) => [v, probed.get(v)!]),
  );
}

// ---------------------------------------------------------------------------
// Pure SignalPoint Builders
// ---------------------------------------------------------------------------

export interface ReleaseContext {
  ecosystem: EcosystemId;
  package: string;
  version: string;
  isLatest: boolean;
  quarterAnchors: string[];
  publishedAt: string | null;
}

export function releaseSignal(
  ctx: ReleaseContext,
  spec: {
    signal: ReleaseSignalId;
    value: SignalValue;
    availability: Availability;
    mandatory?: boolean;
    ruleId?: string;
    details?: SignalDetails;
    traces: readonly FieldTrace[];
  },
): SignalPoint {
  return {
    ecosystem: ctx.ecosystem,
    package: ctx.package,
    version: ctx.version,
    scope: "release",
    isLatest: ctx.isLatest,
    quarterAnchors: ctx.quarterAnchors,
    publishedAt: ctx.publishedAt,
    signal: spec.signal,
    value: spec.value,
    availability: spec.availability,
    ...(spec.mandatory ? { mandatory: true } : {}),
    ruleId: spec.ruleId ?? `${ctx.ecosystem}.${spec.signal}`,
    ...(spec.details ? { details: spec.details } : {}),
    traces: dedupeTraces(spec.traces),
  };
}

export function releaseNoMechanism(
  ctx: ReleaseContext,
  signal: ReleaseSignalId,
  availability: "no_mechanism" | "not_applicable" = "no_mechanism",
): SignalPoint {
  return releaseSignal(ctx, {
    signal,
    value: "false",
    availability,
    ruleId: `${ctx.ecosystem}.${signal}.${availability}`,
    traces: [],
  });
}

export function packageSignal(
  ctx: {
    ecosystem: EcosystemId;
    package: string;
    latestVersion: string | null;
    latestPublishDate: string | null;
  },
  spec: {
    signal: PackageSignalId;
    value: SignalValue;
    availability: Availability;
    ruleId?: string;
    details?: SignalDetails;
    traces: readonly FieldTrace[];
  },
): SignalPoint {
  return {
    ecosystem: ctx.ecosystem,
    package: ctx.package,
    version: ctx.latestVersion,
    scope: "package",
    isLatest: true,
    quarterAnchors: [],
    publishedAt: ctx.latestPublishDate,
    signal: spec.signal,
    value: spec.value,
    availability: spec.availability,
    ruleId: spec.ruleId ?? `${ctx.ecosystem}.${spec.signal}`,
    ...(spec.details ? { details: spec.details } : {}),
    traces: dedupeTraces(spec.traces),
  };
}

/**
 * The package-level `trust_downgrade` signal for a trust-history evaluation; `historyScope`
 * says whether every release or only the stored ones were compared.
 */
export function trustDowngradeSignal(
  ctx: Parameters<typeof packageSignal>[0],
  history: TrustHistoryResult,
  historyScope: "all_releases" | "stored_releases",
): SignalPoint {
  return packageSignal(ctx, {
    signal: "trust_downgrade",
    value: history.downgraded ? "true" : "false",
    availability: "observable",
    details: {
      historyScope,
      latestLevel: history.latest,
      priorLevel: history.prior,
      priorVersion: history.priorVersion,
    },
    traces: history.traces,
  });
}
