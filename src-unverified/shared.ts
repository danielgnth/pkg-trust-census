/**
 * What the report and the charts share: locating the data root and snapshot, reading
 * `aggregate.json` (and its per-ecosystem plug-in metadata), and writing result files.
 * Imports nothing from `src/` but `src/types.ts`.
 */

import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import type { EcosystemId, EcosystemMeta, SnapshotAggregate } from "../src/types.ts";

export const dataRootDefault = (): string => process.env.PKG_TRUST_DATA_DIR ?? "data";

export async function readJsonIfExists<T>(path: string): Promise<T | null> {
  const f = Bun.file(path);
  return (await f.exists()) ? ((await f.json()) as T) : null;
}

/** `data/out/<id>/aggregate.json`, refusing one too old to carry ecosystem metadata. */
export async function loadAggregate(dir: string): Promise<SnapshotAggregate> {
  const agg = await readJsonIfExists<SnapshotAggregate>(join(dir, "aggregate.json"));
  if (!agg) throw new Error(`no ${dir}/aggregate.json — run \`bun run cli aggregate\` first`);
  if (!Array.isArray(agg.ecosystems)) {
    throw new Error(`${dir}/aggregate.json predates ecosystem metadata — re-run \`bun run cli aggregate\``);
  }
  return agg;
}

/** Writes `[name, body]` pairs under `dir` (creating subfolders) and returns the names. */
export async function writeFiles(dir: string, files: ReadonlyArray<readonly [string, string]>): Promise<string[]> {
  for (const [name, body] of files) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await Bun.write(join(dir, name), body);
  }
  return files.map(([name]) => name);
}

/** The snapshot named by `--snapshot`, else the one with the newest `asOf`. */
export async function snapshotFromArgs(dataRoot: string): Promise<string> {
  const { values } = parseArgs({ options: { snapshot: { type: "string" } } });
  if (values.snapshot) {
    // A plain path segment only: the charts step deletes `<data>/out/<id>/charts`.
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(values.snapshot) || values.snapshot.includes("..")) {
      throw new Error(`invalid snapshot id ${JSON.stringify(values.snapshot)}`);
    }
    return values.snapshot;
  }
  const configs: Array<{ snapshotId: string; asOf: string }> = [];
  const dir = join(dataRoot, "snapshots");
  try {
    for await (const f of new Bun.Glob("*.json").scan(dir)) configs.push(await Bun.file(join(dir, f)).json());
  } catch {
    // No snapshots folder: reported below.
  }
  const latest = configs.sort((a, b) => (a.asOf < b.asOf ? 1 : a.asOf > b.asOf ? -1 : 0))[0];
  if (!latest) throw new Error(`no snapshot found in ${dir} (pass --snapshot <id>)`);
  return latest.snapshotId;
}

/** Plug-in metadata from `aggregate.json` (`ecosystems[]`), looked up by ecosystem id. */
export class Ecosystems {
  readonly ids: EcosystemId[];
  readonly #byId: Map<EcosystemId, EcosystemMeta>;

  constructor(readonly list: readonly EcosystemMeta[]) {
    this.ids = list.map((m) => m.id);
    this.#byId = new Map(list.map((m) => [m.id, m]));
  }

  meta(id: EcosystemId): EcosystemMeta {
    const m = this.#byId.get(id);
    if (!m) throw new Error(`aggregate.json has no metadata for ecosystem "${id}"`);
    return m;
  }

  label(id: EcosystemId): string {
    return this.meta(id).label;
  }

  /** Ecosystems present in `ids`, in aggregate (= `ECOSYSTEMS`) order. */
  among(ids: Iterable<EcosystemId>): EcosystemId[] {
    const want = new Set(ids);
    return this.ids.filter((id) => want.has(id));
  }
}
