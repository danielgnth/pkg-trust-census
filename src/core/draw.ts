/**
 * The random layer: a uniform sample of a registry's *active* packages (docs/methodology.md,
 * Random sample).
 *
 * Every package name is listed, the list is sorted and shuffled with a seeded generator, and the
 * shuffled list is walked in order. A name is accepted when the registry's own metadata shows a
 * release in the activity window; the first `n` accepted names are the sample. Drawing uniformly
 * from all names and rejecting inactive ones yields a uniform sample of active packages, and the
 * registry, not the list, decides what is active.
 *
 * The draw is deterministic: the same list and seed give the same order, so a restarted rank
 * stage repeats it. A draw that stops part-way (a registry rate-limiting its activity checks) keeps
 * every check made so far in a journal, and a restart with the same seed replays them without
 * reading a single response again; a different seed starts the journal over.
 *
 * Ecosystem-agnostic: each `src/adapters/<eco>/sample.ts` exports a `DrawSource` (its name
 * list and activity check) that reads everything through a `DrawPort`. The port's I/O
 * implementation (downloads, dump files, BigQuery, the journal file) lives in
 * `src/pipeline/rank/` (`draw-port.ts`, `journal.ts`), so neither this module nor the adapters touch HTTP or disk.
 */

import { createHash } from "node:crypto";
import { uniformInt } from "pure-rand/distribution/uniformInt";
import { xoroshiro128plus } from "pure-rand/generator/xoroshiro128plus";
import type { BulkFile, Candidate, DrawRecord, EcosystemId } from "../types.ts";
import type { EndpointPort, PortContext } from "./endpoint.ts";
import { activityWindowStart } from "./versions.ts";

export type { DrawRecord };
export { ACTIVITY_MONTHS, activityWindowStart, newestBefore } from "./versions.ts";

/** Every package name of a registry, with where the list came from. */
export interface NameList {
  names: string[];
  /** What the list was read from: the files downloaded (URL, sha256, size) or the query run. */
  files: BulkFile[];
  /** How the list was built, in one line, for the draw record. */
  method: string;
  /**
   * Newest release at or before the snapshot per name, when the list itself carries dates (a
   * database dump, Go's index). The activity check then needs no request. A listed name missing
   * here has no release by the snapshot.
   */
  latestRelease?: Map<string, string>;
  /** Why a name missing from `latestRelease` is rejected, when "no release" would mislead. */
  noRelease?: string;
  /**
   * Listed names the registry no longer serves as packages (a list read from a dump keeps them), and
   * why: they are recorded as no package, outside the population, like a name an activity check finds gone.
   */
  gone?: { names: Set<string>; reason: string };
  /**
   * A list too long to download whole, served already in draw order by the source (deps.dev's,
   * shuffled inside BigQuery by the seed). `names` is then empty, and the draw reads pages until it
   * has enough; `files` describes what was read once it is done.
   */
  ordered?: OrderedNames;
  /**
   * Activity check bound to this list (for example, Go's candidate tags from the module index).
   * Used in place of `DrawSource.activity` when present.
   */
  activity?(name: string, port: DrawPort, ctx: DrawContext): Promise<Activity>;
}

export interface OrderedNames {
  listed: number;
  pages(): AsyncGenerator<string[]>;
  files(): BulkFile[];
}

export interface Activity {
  /** Newest release at or before the snapshot, yanked included; null when there is none. */
  latestRelease: string | null;
  /** Why a name is not a package after all (gone since the list was made), if it is not. */
  missing?: string;
  /** Why `latestRelease` is null, when the default reason would mislead. */
  reason?: string;
}

/** What each registry contributes to the draw (`RegistryPlugin.draw`): its name list and activity check. */
export interface DrawSource {
  readonly ecosystem: EcosystemId;
  /** Read once per snapshot, stored with its checksum and reused on a restart. */
  nameList(port: DrawPort, ctx: DrawContext): Promise<NameList>;
  /** Read from the registry's metadata for one package; only called when the list carries no dates. */
  activity?(name: string, port: DrawPort, ctx: DrawContext): Promise<Activity>;
}

export interface DrawContext {
  snapshotId: string;
  asOf: Date;
  /** The draw's seed, for sources that shuffle the list themselves (`NameList.ordered`). */
  seed: string;
  /** Told how a long name list (Go's index crawl) is getting on. */
  progress?: ((message: string) => void) | undefined;
}

/** Resumable scratch files for `DrawPort.assemble`, named relative to the file being assembled. */
export interface PartStore {
  readJson<T>(part: string): Promise<T | null>;
  writeJson(part: string, value: unknown): Promise<void>;
  append(part: string, text: string): Promise<void>;
  /** Creates `part` empty if it does not exist yet. */
  ensure(part: string): Promise<void>;
}

/**
 * Hexagonal outbound port for the random draw: the only way a `DrawSource` reads lists, dumps,
 * and per-package metadata. Every network read is paced by the host policies the plug-ins declare.
 */
export interface DrawPort {
  /** Cached, schema-validated registry reads (the same port `rankTop` and `collect` use). */
  readonly endpoints: EndpointPort;
  /** Cached GET of a raw body, for a check that reads a field no endpoint schema projects. */
  get(url: string, ctx: PortContext): Promise<{ status: number; body: string }>;
  /** Uncached GET of a small text resource (a bucket listing, an index page). */
  text(url: string): Promise<string>;
  /** Downloads `url` once per snapshot as `name`; reused while its stored checksum holds. */
  download(url: string, name: string, headers?: Record<string, string>): Promise<BulkFile>;
  /** The bytes of a file from `download` or `assemble`. */
  read(file: BulkFile): AsyncIterable<Uint8Array>;
  /** A file from `download` or `assemble`, parsed as JSON. */
  json<T>(file: BulkFile): Promise<T>;
  /** A value computed from `file`, stored beside it and reused while the file's checksum holds. */
  derived<T>(file: BulkFile, name: string, build: () => Promise<T>): Promise<T>;
  /**
   * A file built from resumable parts (a paged crawl): `build` writes its parts through the store
   * and returns their names in order; they are concatenated into `name`, which is then reused
   * while `url` (the description recorded in the draw) and its checksum hold.
   */
  assemble(name: string, url: string, build: (parts: PartStore) => Promise<string[]>): Promise<BulkFile>;
  /** A deps.dev BigQuery name list for `system`, already in draw order (`FARM_FINGERPRINT(seed:name)`). */
  seededNames(ecosystem: EcosystemId, system: string): Promise<{ method: string; ordered: OrderedNames }>;
}

/** Activity checks already made under one seed; `add` records more (`src/pipeline/rank/journal.ts`). */
export interface DrawJournal {
  known: Map<string, Activity>;
  add(entries: Array<[string, Activity]>): Promise<void>;
}

/**
 * A seeded Fisher–Yates walk over `names`, yielding them in shuffled order. Only as much of the
 * shuffle is done as is consumed, and the prefix it yields is the prefix a full shuffle would
 * produce. The list is sorted first, so its order as served cannot change the draw.
 */
export function* shuffled(names: readonly string[], seed: string): Generator<string> {
  const pool = [...new Set(names)].sort();
  // 32 bits of the seed's hash: the generator takes a 32-bit integer.
  const rng = xoroshiro128plus(createHash("sha256").update(seed, "utf8").digest().readInt32BE(0));
  for (let i = 0; i < pool.length; i++) {
    const j = uniformInt(rng, i, pool.length - 1);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    yield pool[i]!;
  }
}

/** Thrown when an activity check fails part-way through a draw; the checks made so far are kept. */
export class DrawInterruptedError extends Error {
  constructor(ecosystem: EcosystemId, name: string, checked: number, accepted: number, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`${ecosystem}: draw stopped at "${name}" after ${checked} names checked and ${accepted} accepted: ${reason}`, { cause });
    this.name = "DrawInterruptedError";
  }
}

/**
 * Draws `n` active packages. Activity checks run a batch ahead of the walk, so the host's queue
 * stays busy; a name checked past the `n`th acceptance is dropped from the record, as if never
 * checked, and costs nothing on a re-run (it is cached, and in the journal).
 *
 * A failed check stops the draw at that name, in walk order, after the batch's other checks are
 * journaled: a re-run continues exactly there, so the sample is the one an uninterrupted draw makes.
 */
export async function drawActive(
  source: DrawSource,
  n: number,
  seed: string,
  port: DrawPort,
  ctx: DrawContext,
  onProgress?: (message: string) => void,
  opts: { journal?: (seed: string) => Promise<DrawJournal> } = {},
): Promise<{ candidates: Candidate[]; record: DrawRecord }> {
  onProgress?.(`[${source.ecosystem}] reading the name list`);
  const list = await source.nameList(port, { ...ctx, progress: onProgress });
  const since = activityWindowStart(ctx.asOf).getTime();
  // A list that carries its own dates needs no requests, so there is nothing to journal.
  const journal = opts.journal && !list.latestRelease ? await opts.journal(seed) : null;
  if (journal?.known.size) onProgress?.(`[${source.ecosystem}] resuming: ${journal.known.size} activity checks journaled`);
  const activityCheck = list.activity ?? source.activity;
  const check = async (name: string): Promise<Activity> => {
    if (list.gone?.names.has(name)) return { latestRelease: null, missing: list.gone.reason };
    if (list.latestRelease) return { latestRelease: list.latestRelease.get(name) ?? null };
    const known = journal?.known.get(name);
    if (known) return known;
    if (!activityCheck) throw new Error(`${source.ecosystem}: the name list has no dates and there is no activity check`);
    return activityCheck(name, port, ctx);
  };

  const listed = list.ordered ? list.ordered.listed : new Set(list.names).size;
  const accepted: string[] = [];
  const rejected: DrawRecord["rejected"] = [];
  let checked = 0;
  const batch = list.latestRelease ? 1000 : 16;
  const walk = list.ordered ? inBatches(list.ordered.pages(), batch) : inBatches(pagesOf(shuffled(list.names, seed)), batch);
  while (accepted.length < n) {
    const next = await walk.next();
    if (next.done) break;
    const names = next.value;
    const settled = await Promise.allSettled(names.map(check));
    if (journal) {
      await journal.add(
        names.flatMap((name, i): Array<[string, Activity]> => {
          const r = settled[i]!;
          return r.status === "fulfilled" && !journal.known.has(name) ? [[name, r.value]] : [];
        }),
      );
    }
    for (const [i, name] of names.entries()) {
      if (accepted.length >= n) break;
      const r = settled[i]!;
      if (r.status === "rejected") throw new DrawInterruptedError(source.ecosystem, name, checked, accepted.length, r.reason);
      checked++;
      const a = r.value;
      const t = a.latestRelease ? Date.parse(a.latestRelease) : NaN;
      if (a.missing) rejected.push({ name, reason: a.missing, latestRelease: null, missing: true });
      else if (!Number.isFinite(t)) rejected.push({ name, reason: a.reason ?? list.noRelease ?? "no release by the snapshot", latestRelease: null });
      else if (t < since) rejected.push({ name, reason: "no release in the window", latestRelease: a.latestRelease });
      else accepted.push(name);
    }
    onProgress?.(`[${source.ecosystem}] drew ${accepted.length}/${n} active from ${checked} checked of ${listed}`);
  }

  return {
    candidates: accepted.map((name, i) => ({
      ecosystem: source.ecosystem,
      name,
      layer: "random",
      rank: i + 1,
      rankFrame: "random",
      downloadCount: null,
      dependentCount: null,
    })),
    record: {
      ecosystem: source.ecosystem,
      seed,
      windowStart: new Date(since).toISOString(),
      method: list.method,
      // Local paths stay out of the record: it is published with the sample.
      files: (list.ordered ? list.ordered.files() : list.files).map(({ path: _path, ...file }) => file),
      listed,
      checked,
      notPackages: rejected.filter((r) => r.missing).length,
      accepted: accepted.length,
      rejected,
    },
  };
}

/** A lazy walk as one-name pages, so the shuffle goes no further than the draw. */
async function* pagesOf(items: Iterable<string>): AsyncGenerator<string[]> {
  for (const item of items) yield [item];
}

/**
 * Regroups pages of names into batches of `size`, consuming pages only as batches are taken: a
 * source that pages through a remote result is read no further than the draw walks.
 */
async function* inBatches(pages: AsyncGenerator<string[]> | AsyncIterable<string[]>, size: number): AsyncGenerator<string[]> {
  let buffer: string[] = [];
  for await (const page of pages) {
    for (const name of page) {
      buffer.push(name);
      if (buffer.length === size) {
        yield buffer;
        buffer = [];
      }
    }
  }
  if (buffer.length) yield buffer;
}
