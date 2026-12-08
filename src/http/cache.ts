/**
 * Content-addressed, gzipped response cache plus an integrity manifest, one per snapshot.
 *
 * A snapshot reads only its own responses (`data/cache/{snapshot}/`), so a new snapshot fetches
 * the registries afresh rather than reusing an older one's answers. Payloads and the manifest are
 * git-ignored (npm packuments alone run to hundreds of MB per snapshot); `report` writes a
 * summary of the manifest with its sha256 (`requests.json`), and `verify` checks every referenced
 * payload against `manifest.jsonl`.
 */

import { createHash } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { manifestPathIn, snapshotCacheDir } from "../data-dir.ts";
import type { CacheEntry, EcosystemId } from "../types.ts";

export function manifestPath(snapshotId?: string): string {
  return manifestPathIn(snapshotCacheDir(snapshotId));
}

export function sha256(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

/**
 * Filesystem-safe rendering of a package name that stays human-browsable.
 *
 * Has to survive npm scoped names (`@scope/name`), Go module paths
 * (`github.com/!burnt!sushi/toml`) and Maven coordinates (`group:artifact`) — all of
 * which contain characters that are either path separators or illegal on some platforms.
 */
export function slug(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  // Distinct names must not collide after cleaning ("a/b" and "a_b"), and very long
  // Go module paths would otherwise blow past filename limits.
  const digest = sha256(name).slice(0, 8);
  return `${cleaned.slice(0, 80) || "pkg"}-${digest}`;
}

/**
 * Serialises manifest appends. Concurrent fetches would otherwise interleave partial
 * lines into the file that is supposed to be the integrity record.
 */
class ManifestWriter {
  #tail: Promise<void> = Promise.resolve();

  constructor(readonly path: string) {}

  append(entry: CacheEntry): Promise<void> {
    const write = this.#tail.then(async () => {
      await mkdir(dirname(this.path), { recursive: true });
      await appendFile(this.path, JSON.stringify(entry) + "\n", "utf8");
    });
    // The caller sees its own failure; later appends still run instead of inheriting it.
    this.#tail = write.catch(() => {});
    return write;
  }

  flush(): Promise<void> {
    return this.#tail;
  }
}

export class ResponseCache {
  #manifest: ManifestWriter;
  /** In-memory index of the manifest, keyed by URL. */
  #index = new Map<string, CacheEntry>();
  /** Shared by concurrent first callers, so none of them reads a half-loaded index. */
  #loading: Promise<void> | null = null;
  /** URLs `put` during this run: a manifest load finishing later must not replace them. */
  #written = new Set<string>();
  readonly dir: string;
  /** A moved cache records new payload paths relative to its folder, so it can live anywhere. */
  readonly #relative: boolean;

  /**
   * `snapshotId`: whose responses this cache holds; omitted, the shared root (tests).
   * `dir`: an explicit cache folder instead (`ResponseCache.at`).
   */
  constructor(readonly snapshotId?: string, dir?: string) {
    this.dir = dir ?? snapshotCacheDir(snapshotId);
    this.#relative = dir !== undefined;
    this.#manifest = new ManifestWriter(manifestPathIn(this.dir));
  }

  /**
   * The cache in `dir`, wherever it was copied or unpacked to, so `extract --cache <dir>` can
   * rebuild a snapshot from that folder alone.
   */
  static at(dir: string): ResponseCache {
    return new ResponseCache(undefined, dir);
  }

  /**
   * Where a record's payload lies on disk. Every payload sits at
   * `<cache>/<ecosystem>/<package slug>/<url hash>.json.gz` (`put`), and manifests written by
   * `fetch` name that path from the working directory (`data/cache/<id>/...`). Resolving the
   * last three segments against this cache's folder reads both layouts, and keeps working after
   * the folder is moved.
   */
  payloadPath(entry: CacheEntry): string {
    return join(this.dir, ...entry.path.split(/[\\/]/).slice(-3));
  }

  load(): Promise<void> {
    return (this.#loading ??= this.#readManifest());
  }

  async #readManifest(): Promise<void> {
    const f = Bun.file(manifestPathIn(this.dir));
    if (!(await f.exists())) return;
    const lines = (await f.text()).split("\n").filter((l) => l.trim().length > 0);
    for (const [i, line] of lines.entries()) {
      let e: CacheEntry;
      try {
        e = JSON.parse(line) as CacheEntry;
      } catch (err) {
        // A truncated final line from an interrupted run is recoverable: skip it. Anything
        // earlier is corruption of the integrity record, which `verify` would reject anyway.
        if (i === lines.length - 1) continue;
        throw new Error(`corrupt line ${i + 1} in ${manifestPathIn(this.dir)}: ${(err as Error).message}`);
      }
      // Later lines win, so a re-fetch supersedes an earlier record of the same URL. Entries
      // already written by `put` before the load finished are newer still and are kept.
      if (!this.#written.has(e.url)) this.#index.set(e.url, e);
    }
  }

  /**
   * Returns the cached body for `url`, or null on a miss.
   *
   * Verifies the payload against the manifest's sha256 and treats a mismatch as a miss,
   * so a corrupt or half-written file causes a re-fetch rather than silently poisoning
   * the extract stage.
   */
  async get(url: string): Promise<{ body: string; entry: CacheEntry } | null> {
    await this.load();
    const entry = this.#index.get(url);
    if (!entry) return null;

    const f = Bun.file(this.payloadPath(entry));
    if (!(await f.exists())) return null;

    try {
      const body = Bun.gunzipSync(new Uint8Array(await f.arrayBuffer()));
      const text = new TextDecoder().decode(body);
      if (sha256(text) !== entry.sha256) return null;
      return { body: text, entry };
    } catch {
      return null;
    }
  }

  async put(args: {
    url: string;
    body: string;
    httpStatus: number;
    ecosystem: EcosystemId;
    package: string;
  }): Promise<CacheEntry> {
    const path = join(this.dir, args.ecosystem, slug(args.package), `${sha256(args.url).slice(0, 32)}.json.gz`);
    await mkdir(dirname(path), { recursive: true });
    await Bun.write(path, Bun.gzipSync(new TextEncoder().encode(args.body)));

    const entry: CacheEntry = {
      url: args.url,
      sha256: sha256(args.body),
      bytes: Buffer.byteLength(args.body, "utf8"),
      httpStatus: args.httpStatus,
      fetchedAt: new Date().toISOString(),
      ecosystem: args.ecosystem,
      package: args.package,
      path: this.#relative ? relative(this.dir, path) : path,
    };
    this.#index.set(entry.url, entry);
    this.#written.add(entry.url);
    await this.#manifest.append(entry);
    return entry;
  }

  flush(): Promise<void> {
    return this.#manifest.flush();
  }

  get size(): number {
    return this.#index.size;
  }
}
