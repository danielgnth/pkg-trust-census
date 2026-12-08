import { getPlugin } from "../../../adapters/index.ts";
import { tallyCounts } from "../../../core/stats.ts";
import type {
  ClaimLevel,
  ClaimPoint,
  ClaimSplit,
  ClaimTally,
  EcosystemId,
  LayerAggregate,
  SignalDetails,
  SignalPoint,
  SignalValue,
} from "../../../types.ts";
import { count } from "../../shared/util.ts";
import { bySignal, type LayerInput } from "../input.ts";

/**
 * The signed-claim ladder (none · signed · source named · unknown), read from `source_named`
 * details. "At least signed" and "source named" are shares of the `signed` and `source_named`
 * signals, so they take those signals' availability (an inferred one has no `pctKnown` without
 * an observed negative).
 */
function tally(ecosystem: EcosystemId, rows: readonly SignalPoint[]): ClaimTally {
  const levels = rows.map((r) => (r.details?.claimLevel ?? "unknown") as ClaimLevel);
  const nOf = (l: ClaimLevel) => count(levels, (x) => x === l);
  const { signalMeta } = getPlugin(ecosystem);
  const share = (isTrue: (l: ClaimLevel) => boolean, of: "signed" | "source_named") =>
    tallyCounts(
      levels.map((l): SignalValue => (l === "unknown" ? "unknown" : isTrue(l) ? "true" : "false")),
      signalMeta[of].availability,
    );
  return {
    ecosystem,
    none: nOf("none"),
    signed: nOf("signed"),
    sourceNamed: nOf("source_named"),
    unknown: nOf("unknown"),
    atLeastSigned: share((l) => l !== "none", "signed"),
    sourceNamedShare: share((l) => l === "source_named", "source_named"),
  };
}

/** What the readable signed claims name: repository, commit, workflow. */
function split(ecosystem: EcosystemId, scope: ClaimSplit["scope"], rows: readonly SignalPoint[]): ClaimSplit {
  const claimed = rows.filter((r) => r.details?.claimRead != null);
  const read = claimed.filter((r) => r.details?.claimRead === true);
  const cnt = (pred: (d: SignalDetails) => boolean) => count(read, (r) => pred(r.details!));
  return {
    ecosystem,
    scope,
    claims: claimed.length,
    unread: claimed.length - read.length,
    repositoryAndCommit: cnt((d) => Boolean(d.repository && d.commit)),
    repositoryNoCommit: cnt((d) => Boolean(d.repository && !d.commit)),
    commitNoRepository: cnt((d) => Boolean(!d.repository && d.commit)),
    noSource: cnt((d) => !d.repository && !d.commit),
    commitNoWorkflow: cnt((d) => Boolean(d.commit && !d.workflow)),
    signedNoSource: count(rows, (r) => r.details?.claimLevel === "signed"),
  };
}

/** Claim ladder (latest release and per quarter) and claim contents, for ecosystems with signing. */
export function claims(input: LayerInput): Pick<LayerAggregate, "claims" | "claimSeries" | "claimSplit"> {
  const signing = input.present.filter((e) => getPlugin(e).hasSigning);
  const named = bySignal(input.release);
  const rowsOf = (e: EcosystemId) => named(e, "source_named");
  const latest = (rows: readonly SignalPoint[]) => rows.filter((s) => s.isLatest);

  const claimSeries: ClaimPoint[] = input.quarters.flatMap((quarter) =>
    signing.flatMap((e) => {
      const anchors = rowsOf(e).filter((s) => s.quarterAnchors.includes(quarter));
      return anchors.length ? [{ quarter, ...tally(e, anchors) }] : [];
    }),
  );
  return {
    claims: signing.map((e) => tally(e, latest(rowsOf(e)))),
    claimSeries,
    claimSplit: signing.flatMap((e) => [split(e, "latest", latest(rowsOf(e))), split(e, "stored", rowsOf(e))]),
  };
}
