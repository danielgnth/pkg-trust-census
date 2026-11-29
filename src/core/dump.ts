/**
 * Reading registry dumps and indexes (crates.io's database dump, RubyGems' PostgreSQL dump, Go's
 * module index) for the random draw: tar entries, lines, and PostgreSQL timestamps. Every helper
 * consumes its source by iteration and forwards stream errors, so a truncated or corrupt dump
 * rejects the caller's promise instead of crashing the process.
 */

import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { extract, type Extract } from "tar-stream";

/** The entries of a tar archive (gzipped when `gzip`), from the archive's bytes. */
export function untar(bytes: AsyncIterable<Uint8Array>, opts: { gzip: boolean }): Extract {
  const tar = extract();
  const fail = (err: Error) => tar.destroy(err);
  const source = Readable.from(bytes, { objectMode: false }).on("error", fail);
  if (opts.gzip) source.pipe(createGunzip().on("error", fail)).pipe(tar);
  else source.pipe(tar);
  return tar;
}

/** A tar entry or other pipeable byte stream (node or streamx). */
export interface PipeSource {
  on(event: "error", listener: (err: Error) => void): unknown;
  pipe<T extends NodeJS.WritableStream>(destination: T): T;
}

/** A tar entry (or any byte stream), gunzipped, as an async iterable that rejects on corrupt input. */
export function gunzipped(entry: PipeSource): AsyncIterable<Uint8Array> {
  const gz = createGunzip();
  entry.on("error", (err: Error) => gz.destroy(err));
  return entry.pipe(gz);
}

/** Names and newest release per name read from a registry database dump. */
export interface DumpLatest {
  names: string[];
  releases: Array<[string, string]>;
  /** Listed names the registry no longer serves (see `NameList.gone`). */
  gone?: string[];
}

/**
 * The lines of a byte stream, split like `readline` with `crlfDelay: Infinity` (`\n`, `\r\n`,
 * or a lone `\r`; no empty line after a final newline). Iterating the source directly means a
 * stream error (a truncated download, corrupt gzip) rejects here instead of going unhandled.
 */
export async function* readLines(chunks: AsyncIterable<Uint8Array | string>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  const breaks = /\r\n|\r|\n/g;
  let buf = "";
  for await (const chunk of chunks) {
    buf += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    let start = 0;
    breaks.lastIndex = 0;
    for (let m = breaks.exec(buf); m; m = breaks.exec(buf)) {
      // A `\r` ending the chunk may be the first half of a `\r\n` split across chunks.
      if (m[0] === "\r" && m.index === buf.length - 1) break;
      yield buf.slice(start, m.index);
      start = breaks.lastIndex;
    }
    buf = buf.slice(start);
  }
  buf += decoder.decode();
  if (buf.endsWith("\r")) buf = buf.slice(0, -1);
  if (buf.length > 0) yield buf;
}

/** Parses a PostgreSQL dump timestamp (`2025-03-01 12:00:00.123+00`), as registry database dumps write them. */
export function pgTime(t: string | undefined): string | null {
  if (!t || t === "\\N") return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(
    t.trim(),
  );
  if (!m) return null;
  const zone =
    !m[3] || m[3] === "Z"
      ? "Z"
      : m[3].length === 3
        ? `${m[3]}:00`
        : m[3].replace(/^([+-]\d{2})(\d{2})$/, "$1:$2");
  return `${m[1]}T${m[2]}${zone}`;
}

