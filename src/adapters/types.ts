/**
 * Layer 3 Microkernel contract: every registry plug-in implements `RegistryPlugin`.
 * Plug-ins own their own display metadata, signal availability, launch cutoffs,
 * trust-history scope, host pacing, deps.dev mapping, helper parsers, endpoint schemas,
 * and signal extraction rules.
 * They never touch HTTP clients, rate limiters, or cache files directly; all external
 * reads go through `EndpointPort`.
 */

import type { DrawSource } from "../core/draw.ts";
import type { EndpointPort } from "../core/endpoint.ts";
import type {
  Candidate,
  DepsdevMapping,
  EcosystemId,
  ExtractedPackage,
  HostPolicy,
  LaunchMechanism,
  RankFrame,
  ReleaseSignalId,
  SignalMeta,
  TrustHistoryMeta,
} from "../types.ts";

export interface CollectContext {
  asOf: Date;
}

export interface PluginLaunch {
  readonly mechanism: LaunchMechanism;
  readonly date: string | null;
  readonly note?: string;
}


export interface RegistryPlugin<Bundle = unknown> {
  readonly id: EcosystemId;
  readonly label: string;
  readonly rankFrame: Exclude<RankFrame, "random">;
  readonly hasUpload: boolean;
  readonly hasSigning: boolean;
  readonly signalMeta: Readonly<Record<ReleaseSignalId, SignalMeta>>;
  readonly trustHistory: TrustHistoryMeta;
  readonly launches: readonly PluginLaunch[];
  /** Polite per-host pacing for every host this plug-in reads (endpoints, dumps, indexes). */
  readonly hosts: Readonly<Record<string, HostPolicy>>;
  /** deps.dev coverage of this ecosystem (`registry` stage, `verify --depsdev`), if any. */
  readonly depsdev?: DepsdevMapping;

  /** Ranks the top `n` packages of the ecosystem via `EndpointPort` (`<eco>/sample.ts`). */
  rankTop(n: number, port: EndpointPort): Promise<Candidate[]>;

  /** The random layer's name list and activity check, read via `DrawPort` (`<eco>/sample.ts`). */
  readonly draw: DrawSource;

  /** Collects all schema-validated endpoint responses needed for `candidate`. */
  collect(candidate: Candidate, port: EndpointPort, ctx: CollectContext): Promise<Bundle>;

  /** Pure, synchronous extraction of kept versions and traced `SignalPoint`s from `bundle`. */
  extract(candidate: Candidate, bundle: Bundle, ctx: CollectContext): ExtractedPackage;
}
