/**
 * I/O behind the random draw's `DrawPort` (`src/core/draw.ts`): paced HTTP through `HttpClient`,
 * checksummed downloads and derived values in the snapshot's names directory, resumable
 * assembled files, and deps.dev BigQuery name lists.
 *
 * Adapters' `sample.ts` files see only the port interface, so they never import `src/http/`,
 * `node:fs`, or a provider that does I/O.
 */

import { appendFile, mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { DrawPort, OrderedNames, PartStore } from "../../core/draw.ts";
import type { PortContext } from "../../core/endpoint.ts";
import { LiveCachingPort, sha256File, type HttpClient } from "../../http/client.ts";
import { bigquerySeededNames } from "../../providers/depsdev-bigquery.ts";
import type { BulkFile, EcosystemId } from "../../types.ts";
import { readJsonIfValid, writeFile, writeJson } from "../shared/files.ts";

export class LiveDrawPort implements DrawPort {
  readonly endpoints: LiveCachingPort;

  constructor(
    readonly http: HttpClient,
    readonly ctx: { snapshotId: string; asOf: Date; seed: string; dir: string },
  ) {
    this.endpoints = new LiveCachingPort(http);
  }

  async get(url: string, ctx: PortContext): Promise<{ status: number; body: string }> {
    const res = await this.http.get(url, { ecosystem: ctx.ecosystem, package: ctx.package });
    return { status: res.status, body: res.body };
  }

  async text(url: string): Promise<string> {
    return (await this.http.request(url)).text();
  }

  download(url: string, name: string, headers?: Record<string, string>): Promise<BulkFile> {
    return this.http.download(url, join(this.ctx.dir, name), headers ? { headers } : {});
  }

  read(file: BulkFile): AsyncIterable<Uint8Array> {
    return Bun.file(localPath(file)).stream();
  }

  async json<T>(file: BulkFile): Promise<T> {
    return (await Bun.file(localPath(file)).json()) as T;
  }

  async derived<T>(file: BulkFile, name: string, build: () => Promise<T>): Promise<T> {
    const path = `${localPath(file)}.${name.replace(/[^A-Za-z0-9.-]+/g, "_")}.json`;
    const stored = await readJsonIfValid<{ sha256: string; value: T }>(path);
    if (stored?.sha256 === file.sha256) return stored.value;
    const value = await build();
    // Compact (not `writeJson`): derived values can be hundreds of megabytes.
    await writeFile(path, JSON.stringify({ sha256: file.sha256, value }));
    return value;
  }

  async assemble(
    name: string,
    url: string,
    build: (parts: PartStore) => Promise<string[]>,
  ): Promise<BulkFile> {
    const path = join(this.ctx.dir, name);
    const known = await readJsonIfValid<BulkFile>(`${path}.json`);
    if (known?.url === url && (await Bun.file(path).exists()) && (await sha256File(path)) === known.sha256) {
      return { ...known, path };
    }
    const partsDir = path.replace(/\.[^./]+$/, "");
    await mkdir(partsDir, { recursive: true });
    const fetchedAt = new Date().toISOString();
    const at = (part: string) => join(partsDir, part);
    const store: PartStore = {
      readJson: <T>(part: string) => readJsonIfValid<T>(at(part)),
      writeJson: (part, value) => writeFile(at(part), JSON.stringify(value)),
      async append(part, text) {
        await appendFile(at(part), text);
      },
      async ensure(part) {
        if (!(await Bun.file(at(part)).exists())) await Bun.write(at(part), "");
      },
    };
    const parts = await build(store);

    const partial = `${path}.partial`;
    const sink = Bun.file(partial).writer();
    for (const part of parts) for await (const chunk of Bun.file(at(part)).stream()) sink.write(chunk);
    await sink.end();
    await rename(partial, path);
    const file: BulkFile = {
      url,
      sha256: await sha256File(path),
      bytes: Bun.file(path).size,
      fetchedAt,
      path,
    };
    await writeJson(`${path}.json`, file);
    await rm(partsDir, { recursive: true, force: true });
    return file;
  }

  seededNames(ecosystem: EcosystemId, system: string): Promise<{ method: string; ordered: OrderedNames }> {
    return bigquerySeededNames(ecosystem, system, this.ctx);
  }
}

function localPath(file: BulkFile): string {
  if (!file.path) throw new Error(`no local copy of ${file.url}`);
  return file.path;
}
