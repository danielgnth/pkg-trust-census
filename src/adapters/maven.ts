/**
 * Maven Central adapter.
 *
 * Maven Central has mandated GPG signatures for every deployed file since long before this
 * study, and accepts optional Sigstore bundles alongside them. Neither is reliably
 * discoverable from an index, so both are confirmed per release with a HEAD request.
 *
 * The plan's `search.maven.org` solrsearch path turned out to be unusable: on 2026-10-13
 * its newest Guava release was 33.4.8 (April 2025) while maven-metadata.xml listed 33.7.2.
 * The version list therefore comes from maven-metadata.xml, which is authoritative but
 * undated, and release dates from the `.pom`'s Last-Modified header, probed by binary
 * search exactly as for Go.
 *
 * The metadata's list is not always in deploy order (metadata rebuilt from old repositories is
 * sorted by version, so `commons-collections` ends with its 2004 builds), and the binary search and
 * "latest" both need deploy order. The artifact's directory listing dates every version directory,
 * so the versions are put in the order they were deployed first (`deployOrder`).
 *
 * The listing cannot order directories that share one bulk-import time or have none, so "latest"
 * is settled by the POMs themselves (`latestOf`): the last stable version in deploy order, the last
 * in metadata order and the highest by version number are each dated by their POM's Last-Modified,
 * and the newest wins (ties: the highest version). Usually the three are one version and nothing
 * extra is requested.
 */

import type { Candidate, ExtractedPackage, FetchResult } from "../types.ts";
import type { HttpClient, Source } from "../http/client.ts";
import { GatheringAdapter, type RunContext } from "./types.ts";
import { rankFromEcosystems } from "./ecosystems.ts";
import { noMechanism, observed, selectKeptVersions, type KeptVersion, type VersionRecord } from "../extract/signals.ts";
import { probeAnchorDates } from "../extract/probe.ts";
import { fulcioClaims, fulcioSourceRef, namesSource, type SourceClaim } from "../extract/fulcio.ts";
import { trustHistory, type TrustLevel } from "../extract/trust.ts";
import { isMavenPrerelease } from "../extract/versions.ts";
import type { PersonalData } from "../publish/redact.ts";

const REPO = "https://repo1.maven.org/maven2";

/** `group:artifact` → the artifact's directory in the repository layout. */
export function artifactBase(coordinates: string): string {
  const [group, artifact] = coordinates.split(":");
  if (!group || !artifact) throw new Error(`not a Maven coordinate: "${coordinates}"`);
  return `${REPO}/${group.replace(/\./g, "/")}/${artifact}`;
}

export function pomUrl(coordinates: string, version: string): string {
  const artifact = coordinates.split(":")[1]!;
  return `${artifactBase(coordinates)}/${version}/${artifact}-${version}.pom`;
}

/**
 * The repository's directory listing: each version directory with the time it was deployed, or
 * null where the listing shows "-" (directories imported before Central recorded the time).
 */
export function parseListing(html: string): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const m of html.matchAll(/<a href="([^"/]+)\/"[^>]*>[^<]*<\/a>\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2}|-)/g)) {
    out.set(decodeURIComponent(m[1]!), m[2] === "-" ? null : `${m[2]!.replace(" ", "T")}:00Z`);
  }
  return out;
}

/**
 * `versions` in deploy order: undated directories first (the oldest imports, in metadata order),
 * then dated ones by time, ties in metadata order. Without a listing, the metadata order stands.
 */
export function deployOrder(versions: string[], deployed: Map<string, string | null> | null): string[] {
  if (!deployed || deployed.size === 0) return versions;
  const at = (v: string) => {
    const t = deployed.get(v);
    return t ? Date.parse(t) : Number.NEGATIVE_INFINITY;
  };
  return versions.map((v, i) => ({ v, i, t: at(v) })).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.v);
}

/**
 * Orders two version strings by their numeric parts, then qualifiers (a number outranks a word).
 * Only used to break ties between candidates for "latest", never to order a history.
 */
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
    if (!nx && x.toLowerCase() !== y.toLowerCase()) return x.toLowerCase() < y.toLowerCase() ? -1 : 1;
  }
  return 0;
}

/**
 * The latest release among the candidates (deploy order's last, metadata order's last, the highest
 * version): the newest POM, ties to the highest version. Undated candidates lose to dated ones; with
 * none dated, deploy order's last stands.
 */
export async function latestOf(deployed: string[], listed: string[], dateOf: (v: string) => Promise<string | null>): Promise<string | null> {
  const last = deployed.at(-1);
  if (!last) return null;
  const highest = [...deployed].sort(compareMavenVersions).at(-1)!;
  const candidates = [...new Set([last, listed.at(-1) ?? last, highest])].filter((v) => deployed.includes(v));
  if (candidates.length === 1) return last;
  const dated: Array<{ v: string; t: number }> = [];
  for (const v of candidates) {
    const d = await dateOf(v);
    if (d) dated.push({ v, t: Date.parse(d) });
  }
  if (dated.length === 0) return last;
  return dated.sort((a, b) => b.t - a.t || compareMavenVersions(b.v, a.v))[0]!.v;
}

/** Just enough XML: the metadata file is machine-written and flat. */
export function parseMetadata(xml: string): { versions: string[]; release: string | null } {
  const versions = [...xml.matchAll(/<version>\s*([^<\s]+)\s*<\/version>/g)].map((m) => m[1]!);
  const release = /<release>\s*([^<\s]+)\s*<\/release>/.exec(xml)?.[1] ?? null;
  return { versions, release };
}

interface Probe {
  asc: FetchResult;
  /** Only when neither POM signature is there: a release may sign its jar alone. */
  jarAsc: FetchResult | null;
  /** GET rather than HEAD: the bundle's certificate carries the source commit. */
  sigstore: FetchResult;
  /** slsa-github-generator's naming: `{artifactId}-{version}.jar.build.slsa`. */
  slsa: FetchResult;
}

interface SigstoreBundle {
  verificationMaterial?: {
    certificate?: { rawBytes?: string };
    x509CertificateChain?: { certificates?: Array<{ rawBytes?: string }> };
  };
}

interface Raw {
  kept: KeptVersion<VersionRecord>[];
  probes: Map<string, Probe>;
}

export class MavenAdapter extends GatheringAdapter<Raw> {
  readonly id = "maven" as const;
  readonly rankFrame = "dependents" as const;

  /** Maven Central publishes no download counts; dependents is the only available frame. */
  async rank(n: number, http: HttpClient): Promise<Candidate[]> {
    const rows = await rankFromEcosystems(http, {
      ecosystem: this.id,
      registry: "repo1.maven.org",
      sort: "dependent_packages_count",
      n,
    });
    return rows
      .filter((r) => r.dependent_packages_count != null && r.name.includes(":"))
      .map((r, i) => ({
        ecosystem: this.id,
        name: r.name,
        layer: "top" as const,
        rank: i + 1,
        rankFrame: this.rankFrame,
        downloadCount: null,
        dependentCount: r.dependent_packages_count,
      }));
  }

  protected async gather(candidate: Candidate, src: Source, ctx: RunContext): Promise<Raw> {
    const opts = { ecosystem: this.id, package: candidate.name };
    const head = { ...opts, method: "HEAD" as const };

    const meta = await src.get(`${artifactBase(candidate.name)}/maven-metadata.xml`, opts);
    if (meta.status !== 200) throw new Error(`Maven Central has no "${candidate.name}" (HTTP ${meta.status})`);
    const { versions: listed, release } = parseMetadata(meta.body);
    const listing = await src.get(`${artifactBase(candidate.name)}/`, opts);
    const versions = deployOrder(listed, listing.status === 200 ? parseListing(listing.body) : null);

    const dateOf = async (v: string): Promise<string | null> => {
      const res = await src.get(pomUrl(candidate.name, v), head);
      if (res.status !== 200) return null;
      const lm = (JSON.parse(res.body) as Record<string, string>)["last-modified"];
      return lm && Number.isFinite(Date.parse(lm)) ? new Date(lm).toISOString() : null;
    };

    // Deploy order, which is what the binary search needs.
    const stable = versions.filter((v) => !isMavenPrerelease(v));
    const probed = await probeAnchorDates(stable, dateOf, ctx.asOf);
    // `<release>` is simply the last non-SNAPSHOT deployed, which can be an alpha
    // (slf4j-api's is 2.1.0-alpha1); the latest is the stable release deployed last, checked
    // against the POMs where the order is in doubt.
    const latest = (await latestOf(stable, listed.filter((v) => !isMavenPrerelease(v)), dateOf)) ?? release;
    if (latest && !probed.has(latest)) probed.set(latest, await dateOf(latest));

    const records = [...probed].map(([version, publishedAt]) => ({ version, publishedAt }));
    const kept = selectKeptVersions(records, latest, ctx.asOf);

    const probes = new Map<string, Probe>();
    for (const { record } of kept) {
      const pom = pomUrl(candidate.name, record.version);
      const artifact = candidate.name.split(":")[1]!;
      const asc = await src.get(`${pom}.asc`, head);
      const sigstore = await src.get(`${pom}.sigstore.json`, opts);
      const jar = `${artifactBase(candidate.name)}/${record.version}/${artifact}-${record.version}.jar`;
      probes.set(record.version, {
        asc,
        sigstore,
        jarAsc: asc.status !== 200 && sigstore.status !== 200 ? await src.get(`${jar}.asc`, head) : null,
        slsa: await src.get(`${jar}.build.slsa`, head),
      });
    }
    return { kept, probes };
  }

  protected build(candidate: Candidate, raw: Raw): ExtractedPackage {
    const latest = raw.kept.find((k) => k.isLatest)?.record;
    const claims = new Map(raw.kept.map(({ record }) => [record.version, claimOf(raw.probes.get(record.version)!)]));

    return {
      ecosystem: this.id,
      name: candidate.name,
      latestVersion: latest?.version ?? null,
      latestPublishDate: latest?.publishedAt ?? null,
      maintainerCount: null,
      maintainerCountSource: "unavailable: Maven Central exposes no publisher list",
      repositoryUrl: null,
      fetchError: null,
      // Signatures are probed for the stored releases only, so the history is the latest against its
      // quarter anchors: a downgrade found is real, the share is a lower bound.
      trust: trustHistory(
        raw.kept.map(({ record }) => ({ version: record.version, publishedAt: record.publishedAt, prerelease: false, evidence: trustLevelOf(raw.probes.get(record.version)!, claims.get(record.version)) })),
        latest?.version ?? null,
      ),
      versions: raw.kept.map(({ record, isLatest, quarterAnchor }) => {
        const p = raw.probes.get(record.version)!;
        const pom = pomUrl(candidate.name, record.version);
        const asc = p.asc.status === 200 ? `${pom}.asc` : p.jarAsc?.status === 200 ? p.jarAsc.url : null;
        const sigstore = p.sigstore.status === 200 ? `${pom}.sigstore.json` : null;
        const slsa = p.slsa.status === 200 ? p.slsa.url : null;
        const cert = sigstore ? certSource(p.sigstore.body) : null;
        const claim = claims.get(record.version);
        return {
          version: record.version,
          publishedAt: record.publishedAt,
          isLatest,
          quarterAnchor,
          ...(claim !== undefined ? { claim } : {}),
          signals: [
            noMechanism("identity_publish", "the Central Portal authenticates deployments with user tokens only"),
            // The `ec` index cannot be trusted for this (docs/registries.md, Maven Central), hence the HEAD.
            observed(
              "artifact_signature",
              asc ?? sigstore,
              "repo1.maven.org HEAD {artifact}-{v}.pom.asc / .pom.sigstore.json, else .jar.asc (HTTP 200 = present)",
              [p.asc, p.sigstore, p.jarAsc],
            ),
            noMechanism("registry_integrity", "Central serves publisher-uploaded checksums and signs nothing itself"),
            // Not validated or indexed by Central; found by slsa-github-generator's file name.
            observed("build_provenance", slsa, "repo1.maven.org HEAD {artifact}-{v}.jar.build.slsa (HTTP 200 = present)", p.slsa),
            observed(
              "source_link",
              cert ? `${cert.repository ?? "unknown repository"}@${cert.digest}` : slsa,
              "repo1.maven.org .pom.sigstore.json Fulcio certificate, or .jar.build.slsa",
              [p.sigstore, p.slsa],
            ),
            observed(
              "transparency_log",
              sigstore,
              "repo1.maven.org HEAD {artifact}-{v}.pom.sigstore.json (Sigstore bundles are Rekor-logged)",
              p.sigstore,
            ),
            noMechanism("mfa_enforced", "deployments authenticate with user tokens; account MFA is never required"),
          ],
        };
      }),
    };
  }
}

/** The Sigstore bundle's certificate claims; undefined without a bundle, null when it is unreadable. */
function claimOf(p: Probe): SourceClaim | null | undefined {
  if (p.sigstore.status !== 200) return undefined;
  try {
    const vm = (JSON.parse(p.sigstore.body) as SigstoreBundle).verificationMaterial;
    return fulcioClaims(vm?.certificate?.rawBytes ?? vm?.x509CertificateChain?.certificates?.[0]?.rawBytes);
  } catch {
    return null;
  }
}

/** Each bundle by what its own certificate names; a PGP signature, or a bundle naming no source, is "signed". */
function trustLevelOf(p: Probe, claim: SourceClaim | null | undefined): TrustLevel {
  if (namesSource(claim)) return "source_named";
  return p.asc.status === 200 || p.jarAsc?.status === 200 || p.sigstore.status === 200 || p.slsa.status === 200 ? "signed" : "none";
}

function certSource(body: string) {
  try {
    const vm = (JSON.parse(body) as SigstoreBundle).verificationMaterial;
    return fulcioSourceRef(vm?.certificate?.rawBytes ?? vm?.x509CertificateChain?.certificates?.[0]?.rawBytes);
  } catch {
    return null;
  }
}

/**
 * POMs name developers, but they are only probed with HEAD, whose stored body is three headers.
 * A Sigstore bundle signed with a personal identity carries an email in its certificate, which
 * the publish step blanks for every registry (src/publish/redact.ts).
 */
export const PERSONAL_DATA: PersonalData[] = [];
