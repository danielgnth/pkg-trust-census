/**
 * RubyGems samples: the top layer from ecosyste.ms by downloads (`rankTop`), and the random layer
 * (`drawSource`) from the weekly PostgreSQL dump (`rubygems` and `versions` tables).
 */

import type { DrawPort, DrawSource } from "../../core/draw.ts";
import { gunzipped, pgTime, readLines, untar, type DumpLatest } from "../../core/dump.ts";
import type { EndpointPort } from "../../core/endpoint.ts";
import { newestBefore } from "../../core/versions.ts";
import { rankFromEcosystems } from "../../providers/ecosystems-ms.ts";
import type { Candidate } from "../../types.ts";

export async function rankTop(n: number, port: EndpointPort): Promise<Candidate[]> {
  const rows = await rankFromEcosystems(port, {
    ecosystem: "rubygems",
    registry: "rubygems.org",
    sort: "downloads",
    n,
    accept: (r) => r.downloads != null,
  });
  return rows
    .map((r, i) => ({
      ecosystem: "rubygems",
      name: r.name,
      layer: "top",
      rank: i + 1,
      rankFrame: "downloads",
      downloadCount: r.downloads,
      dependentCount: null,
    }));
}


const RUBYGEMS_DUMPS = "https://s3-us-west-2.amazonaws.com/rubygems-dumps";

export const drawSource: DrawSource = {
  ecosystem: "rubygems",
  async nameList(port, ctx) {
    const key = await rubygemsDumpKey(port, ctx.asOf);
    const file = await port.download(`${RUBYGEMS_DUMPS}/${key}`, "rubygems-public_postgresql.tar");
    const latest = await port.derived(file, `indexed-latest-${ctx.asOf.toISOString()}`, () =>
      rubygemsLatest(port.read(file), ctx.asOf),
    );
    return {
      names: latest.names,
      latestRelease: new Map(latest.releases),
      gone: {
        names: new Set(latest.gone),
        reason: "every version yanked or removed (none indexed)",
      },
      files: [file],
      method: "RubyGems.org weekly PostgreSQL dump: rubygems, and versions.created_at and indexed",
    };
  },
};

/** The newest public PostgreSQL dump in the RubyGems S3 bucket taken at or before `asOf`. */
async function rubygemsDumpKey(port: DrawPort, asOf: Date): Promise<string> {
  const keys: string[] = [];
  let token: string | null = null;
  do {
    const url: string = `${RUBYGEMS_DUMPS}/?list-type=2&prefix=production/public_postgresql/${token ? `&continuation-token=${encodeURIComponent(token)}` : ""}`;
    const xml: string = await port.text(url);
    // An S3 error or an HTML page would read as "no dumps" and end the listing early.
    if (!/<ListBucketResult[\s>]/.test(xml)) throw new Error(`not an S3 bucket listing: ${url}`);
    keys.push(...[...xml.matchAll(/<Key>([^<]+public_postgresql\.tar)<\/Key>/g)].map((m) => m[1]!));
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
      ? (/<NextContinuationToken>([^<]+)</.exec(xml)?.[1] ?? null)
      : null;
  } while (token);
  const dated = keys
    .map((key) => ({ key, at: /(\d{4})\.(\d{2})\.(\d{2})\.(\d{2})\.(\d{2})\.(\d{2})/.exec(key) }))
    .filter((k) => k.at)
    .map((k) => ({
      key: k.key,
      at: Date.parse(
        `${k.at![1]}-${k.at![2]}-${k.at![3]}T${k.at![4]}:${k.at![5]}:${k.at![6]}Z`,
      ),
    }))
    .filter((k) => k.at <= asOf.getTime())
    .sort((a, b) => b.at - a.at);
  if (!dated[0]) throw new Error("no RubyGems PostgreSQL dump taken before the snapshot");
  return dated[0].key;
}

/**
 * Newest `versions.created_at` at or before `asOf` per gem, from the dump tarball's bytes; a gem
 * with versions but none indexed is `gone`.
 */
export async function rubygemsLatest(dump: AsyncIterable<Uint8Array>, asOf: Date): Promise<DumpLatest> {
  const names = new Map<string, string>();
  const newest = new Map<string, string>();
  const withVersions = new Set<string>();
  const indexed = new Set<string>();
  for await (const entry of untar(dump, { gzip: false })) {
    if (!entry.header.name.endsWith(".sql.gz")) {
      entry.resume();
      continue;
    }
    // A COPY block's column positions, looked up once per block rather than once per row of a
    // multi-million-row dump; a missing column fails loudly instead of reading `undefined`.
    let block: { table: string; at: Record<string, number> } | null = null;
    for await (const line of readLines(gunzipped(entry))) {
      if (!block) {
        const copy = /^COPY public\.(rubygems|versions) \(([^)]+)\) FROM stdin;$/.exec(line);
        if (copy) {
          const table = copy[1]!;
          const columns = copy[2]!.split(",").map((c) => c.trim());
          const needed = table === "rubygems" ? ["id", "name"] : ["rubygem_id", "indexed", "created_at"];
          const at = Object.fromEntries(needed.map((c) => [c, columns.indexOf(c)]));
          const missing = needed.filter((c) => at[c]! < 0);
          if (missing.length) throw new Error(`RubyGems dump: ${table} lacks column(s) ${missing.join(", ")}`);
          block = { table, at };
        }
        continue;
      }
      if (line === "\\.") {
        block = null;
        continue;
      }
      const cells = line.split("\t");
      const at = block.at;
      if (block.table === "rubygems") names.set(cells[at.id!]!, cells[at.name!]!);
      else {
        const id = cells[at.rubygem_id!]!;
        withVersions.add(id);
        if (cells[at.indexed!] === "t") indexed.add(id);
        const t = newestBefore([newest.get(id), pgTime(cells[at.created_at!])], asOf);
        if (t) newest.set(id, t);
      }
    }
  }
  if (names.size === 0) throw new Error("no rubygems table in the RubyGems dump");
  return {
    names: [...names.values()],
    releases: [...newest].flatMap(([id, t]): Array<[string, string]> =>
      names.has(id) ? [[names.get(id)!, t]] : [],
    ),
    gone: [...withVersions]
      .filter((id) => !indexed.has(id) && names.has(id))
      .map((id) => names.get(id)!),
  };
}
