import { WireParseError } from "../../core/wire.ts";

const REPO = "https://repo1.maven.org/maven2";

export function mavenArtifactBase(coordinates: string): string {
  const [group, artifact] = coordinates.split(":");
  if (!group || !artifact) throw new Error(`invalid Maven coordinate: "${coordinates}"`);
  return `${REPO}/${group.replace(/\./g, "/")}/${artifact}`;
}

export function mavenPomUrl(coordinates: string, version: string): string {
  const artifact = coordinates.split(":")[1]!;
  return `${mavenArtifactBase(coordinates)}/${version}/${artifact}-${version}.pom`;
}

export function mavenJarUrl(coordinates: string, version: string): string {
  const artifact = coordinates.split(":")[1]!;
  return `${mavenArtifactBase(coordinates)}/${version}/${artifact}-${version}.jar`;
}

export function isMavenPrerelease(v: string): boolean {
  return /(^|[.\-_])(alpha|beta|milestone|rc|cr|m|a|b|snapshot|snap|preview|devpreview|ea|dev|edr|prd|pfd|draft)[.\-_]?\d*([.\-_]|$)/i.test(
    v,
  );
}

export function parseMavenMetadataXml(xml: string): { release: string | null; versions: string[] } {
  if (!/<metadata[\s>]/.test(xml)) {
    throw new WireParseError("maven.metadata_xml", "missing <metadata> root element");
  }
  // Only `<versioning><versions>`: a legacy top-level `<version>` (the artifact's own) is not a
  // release list entry, and the verifier's parse selects `versioning > versions > version`.
  const list = /<versions>([\s\S]*?)<\/versions>/.exec(xml)?.[1] ?? "";
  const versions = [...list.matchAll(/<version>\s*([^<\s]+)\s*<\/version>/g)].map((m) => m[1]!);
  const release = /<release>\s*([^<\s]+)\s*<\/release>/.exec(xml)?.[1] ?? null;
  return { release, versions };
}

export function parseMavenDirListingHtml(html: string): { entries: Record<string, string | null> } {
  if (!/<html|<pre|<a\s+href=/i.test(html)) {
    throw new WireParseError("maven.dir_listing", "missing HTML directory listing landmarks");
  }
  const entries: Record<string, string | null> = {};
  for (const m of html.matchAll(
    /<a href="([^"/]+)\/"[^>]*>[^<]*<\/a>\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2}|-)/g,
  )) {
    entries[decodeURIComponent(m[1]!)] = m[2] === "-" ? null : `${m[2]!.replace(" ", "T")}:00Z`;
  }
  return { entries };
}

export function deployOrder(
  versions: readonly string[],
  entries: Record<string, string | null> | null,
): string[] {
  if (!entries || Object.keys(entries).length === 0) return [...versions];
  const at = (v: string) => {
    const t = entries[v];
    return t ? Date.parse(t) : Number.NEGATIVE_INFINITY;
  };
  return versions
    .map((v, i) => ({ v, i, t: at(v) }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.v);
}

export function compareMavenVersions(a: string, b: string): number {
  const parts = (v: string) => v.split(/[.\-_]/).filter(Boolean);
  const [pa, pb] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const [x, y] = [pa[i], pb[i]];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const [nx, ny] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (nx && ny && Number(x) !== Number(y)) return Number(x) - Number(y);
    if (nx !== ny) return nx ? 1 : -1;
    if (!nx && x.toLowerCase() !== y.toLowerCase()) {
      return x.toLowerCase() < y.toLowerCase() ? -1 : 1;
    }
  }
  return 0;
}

export async function latestMavenCandidate(
  deployed: readonly string[],
  listed: readonly string[],
  dateOf: (v: string) => Promise<string | null>,
): Promise<string | null> {
  const last = deployed.at(-1);
  if (!last) return null;
  const highest = [...deployed].sort(compareMavenVersions).at(-1)!;
  const candidates = [...new Set([last, listed.at(-1) ?? last, highest])].filter((v) =>
    deployed.includes(v),
  );
  if (candidates.length === 1) return last;
  const dated: Array<{ v: string; t: number }> = [];
  for (const v of candidates) {
    const d = await dateOf(v);
    if (d) dated.push({ v, t: Date.parse(d) });
  }
  if (dated.length === 0) return last;
  return dated.sort((a, b) => b.t - a.t || compareMavenVersions(b.v, a.v))[0]!.v;
}

/** deps.dev system name for this ecosystem (REST API, BigQuery `System`). */
export const DEPSDEV_SYSTEM = "MAVEN";
