/**
 * Go adapter.
 *
 * Go has no publisher accounts: the module proxy fetches from VCS on demand, and every
 * module version a client downloads is checked against the sum.golang.org transparency
 * log. So transparency-log inclusion is mandatory and observable, while identity, signing
 * and MFA have no mechanism at all — the case two booleans would score as zero.
 *
 * The proxy lists versions without dates, so release dates are probed per version via
 * `.info` and quarter anchors are found by binary search (src/extract/probe.ts).
 */

import type { Candidate, ExtractedPackage, FetchResult } from "../types.ts";
import type { HttpClient, Source } from "../http/client.ts";
import { GatheringAdapter, type RunContext } from "./types.ts";
import { rankFromEcosystems } from "./ecosystems.ts";
import { impliedBy, noMechanism, observed, selectKeptVersions, type KeptVersion, type VersionRecord } from "../extract/signals.ts";
import { probeAnchorDates } from "../extract/probe.ts";
import semver from "semver";
import { isSemverPrerelease } from "../extract/versions.ts";
import type { PersonalData } from "../publish/redact.ts";

const PROXY = "https://proxy.golang.org";
const SUMDB = "https://sum.golang.org";

/**
 * Module proxy case-encoding: each uppercase letter becomes `!` plus its lowercase form,
 * so `github.com/BurntSushi/toml` is requested as `github.com/!burnt!sushi/toml`. Missing
 * this fetches a different (usually nonexistent) module without any error.
 */
export function escapeModulePath(path: string): string {
  return path.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`);
}

export function goLatestUrl(modulePath: string): string {
  return `${PROXY}/${escapeModulePath(modulePath)}/@latest`;
}

export function goInfoUrl(modulePath: string, version: string): string {
  return `${PROXY}/${escapeModulePath(modulePath)}/@v/${escapeModulePath(version)}.info`;
}

/**
 * Normalises a proxy `.info` `Time`. Go's zero `time.Time` (`0001-01-01T00:00:00Z`, served by
 * some custom proxies such as buf.build) means no timestamp was recorded, not year 1 AD.
 */
export function goInfoTime(time: string | undefined): string | null {
  if (!time || time.startsWith("0001-01-01T00:00:00")) return null;
  return time;
}

export interface GoInfo {
  Version: string;
  Time?: string;
  Origin?: { VCS?: string; URL?: string; Ref?: string; Hash?: string };
}

interface Kept extends VersionRecord {
  info: GoInfo | null;
  /** The `.info` (or `@latest`) response `info` was read from. */
  infoRes: FetchResult | null;
}

interface Raw {
  kept: KeptVersion<Kept>[];
  sumdb: Map<string, FetchResult>;
  latest: GoInfo | null;
  /** Every tag the proxy lists, for expanding retraction ranges. */
  tags: string[];
  /** The latest version's go.mod, whose retract directives apply to the whole module. */
  latestMod: string | null;
}

export class GoAdapter extends GatheringAdapter<Raw> {
  readonly id = "go" as const;
  readonly rankFrame = "dependents" as const;

  /** Go publishes no download counts anywhere; dependents is the only available frame. */
  async rank(n: number, http: HttpClient): Promise<Candidate[]> {
    const rows = await rankFromEcosystems(http, {
      ecosystem: this.id,
      registry: "proxy.golang.org",
      sort: "dependent_packages_count",
      n,
    });
    return rows
      .filter((r) => r.dependent_packages_count != null)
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
    // The proxy answers 410 Gone for modules it cannot serve: a fact, not a failure.
    const opts = { ecosystem: this.id, package: candidate.name, acceptStatuses: [410] };
    const mod = escapeModulePath(candidate.name);

    const list = await src.get(`${PROXY}/${mod}/@v/list`, opts);
    const { data: latest, res: latestRes } = await src.getJson<GoInfo>(goLatestUrl(candidate.name), opts);
    if (list.status !== 200 && !latest) {
      throw new Error(`proxy.golang.org cannot serve "${candidate.name}" (HTTP ${list.status})`);
    }

    const infos = new Map<string, { data: GoInfo | null; res: FetchResult }>();
    const infoOf = async (v: string): Promise<GoInfo | null> => {
      if (!infos.has(v)) infos.set(v, await src.getJson<GoInfo>(goInfoUrl(candidate.name, v), opts));
      return infos.get(v)!.data;
    };

    const tags = list.status === 200 ? list.body.split("\n").map((s) => s.trim()).filter(Boolean) : [];
    const stable = tags.filter((t) => semver.valid(t) && !isSemverPrerelease(t)).sort(semver.compare);
    const probed = await probeAnchorDates(stable, async (v) => goInfoTime((await infoOf(v))?.Time), ctx.asOf);

    const records: Kept[] = [...probed].map(([version, publishedAt]) => ({
      version,
      publishedAt,
      info: infos.get(version)?.data ?? null,
      infoRes: infos.get(version)?.res ?? null,
    }));
    // `@latest` may name a pseudo-version for an untagged module; it is still what
    // `go get` resolves, so it is kept as the latest version. When `@latest` is 404 and
    // no probed version has a date, fall back to the newest tag in `@v/list`.
    const hasDated = records.some((r) => r.publishedAt != null);
    const latestVersion = latest?.Version ?? (hasDated ? null : (stable.at(-1) ?? tags.at(-1) ?? null));
    if (latestVersion && !probed.has(latestVersion)) {
      if (latest) {
        records.push({ version: latest.Version, publishedAt: goInfoTime(latest.Time), info: latest, infoRes: latestRes });
      } else {
        const info = await infoOf(latestVersion);
        records.push({
          version: latestVersion,
          publishedAt: goInfoTime(info?.Time),
          info,
          infoRes: infos.get(latestVersion)?.res ?? null,
        });
      }
    }
    const kept = selectKeptVersions(records, latestVersion, ctx.asOf);

    const sumdb = new Map<string, FetchResult>();
    for (const { record } of kept) {
      // 404 and 410 both mean "not in the log"; the client caches 404 as a fact already.
      sumdb.set(record.version, await src.get(`${SUMDB}/lookup/${mod}@${escapeModulePath(record.version)}`, opts));
    }
    // Retractions live in the latest go.mod and apply to earlier versions (go.dev/ref/mod).
    const modRes = latest ? await src.get(`${PROXY}/${mod}/@v/${escapeModulePath(latest.Version)}.mod`, opts) : null;
    return { kept, sumdb, latest, tags, latestMod: modRes?.status === 200 ? modRes.body : null };
  }

  protected build(candidate: Candidate, raw: Raw): ExtractedPackage {
    const latest = raw.kept.find((k) => k.isLatest)?.record;
    const origin = raw.latest?.Origin;

    return {
      ecosystem: this.id,
      name: candidate.name,
      latestVersion: latest?.version ?? raw.latest?.Version ?? null,
      latestPublishDate: latest?.publishedAt ?? null,
      maintainerCount: null,
      maintainerCountSource: "unavailable: Go has no publisher accounts",
      repositoryUrl: origin?.URL ?? forgeRoot(candidate.name),
      fetchError: null,
      versions: raw.kept.map(({ record, isLatest, quarterAnchor }) => {
        const lookup = raw.sumdb.get(record.version)!;
        const logged = lookup.status === 200 ? lookup.body.split("\n")[0] : null;
        const o = record.info?.Origin;
        return {
          version: record.version,
          publishedAt: record.publishedAt,
          isLatest,
          quarterAnchor,
          signals: [
            noMechanism("identity_publish", "Go has no publisher accounts; modules are served from VCS"),
            noMechanism("artifact_signature", "module authors cannot sign; integrity comes from the checksum database"),
            // The checksum database is Google vouching for the module's hash in a signed
            // tree head: the same role npm's registry signatures play.
            observed(
              "registry_integrity",
              logged ? `sum.golang.org signed tree head over ${logged}` : null,
              "sum.golang.org /lookup/{mod}@{v} (signed note)",
              lookup,
            ),
            noMechanism("build_provenance", "Go has no build step and no attestation format"),
            // The proxy's own record of the commit it fetched. Older versions predate
            // Origin, hence `unknown` rather than `false`.
            impliedBy(
              "source_link",
              o?.Hash ? `${o.VCS ?? "vcs"} ${o.URL ?? ""} ${o.Ref ?? ""} @ ${o.Hash}`.replace(/\s+/g, " ") : null,
              "proxy.golang.org /@v/{v}.info Origin (proxy-recorded VCS source)",
              record.infoRes,
            ),
            observed(
              "transparency_log",
              logged ? `sum.golang.org record ${logged}` : null,
              "sum.golang.org /lookup/{mod}@{v} (HTTP 200 = logged)",
              lookup,
            ),
            noMechanism("mfa_enforced", "Go has no publisher accounts"),
          ],
        };
      }),
      // Retracted versions are undated without one .info request each, so they are
      // counted over the module's whole history and the denominator is left unknown.
      withdrawals: raw.latestMod == null ? [] : [{ kind: "retracted", versionsInWindow: null, withdrawn: retractedVersions(raw.latestMod, raw.tags) }],
    };
  }
}

/** One `retract` entry: a single version, or an inclusive [low, high] range. */
export interface Retraction {
  low: string;
  high: string;
}

/**
 * Parses the retract directives of a go.mod: `retract v1.0.0`, `retract [v1.0.0, v1.0.5]`,
 * and the block form `retract ( ... )`, ignoring `//` comments (the rationale).
 */
export function parseRetractions(gomod: string): Retraction[] {
  const out: Retraction[] = [];
  const entry = (text: string) => {
    const t = text.replace(/\/\/.*$/, "").trim();
    if (!t) return;
    const range = /^\[\s*(\S+?)\s*,\s*(\S+?)\s*\]$/.exec(t);
    if (range) out.push({ low: range[1]!, high: range[2]! });
    else if (/^v\S+$/.test(t)) out.push({ low: t, high: t });
  };
  let inBlock = false;
  for (const line of gomod.split("\n")) {
    const l = line.trim();
    if (inBlock) {
      if (l.startsWith(")")) inBlock = false;
      else entry(l);
    } else if (/^retract\s*\(/.test(l)) {
      inBlock = true;
    } else if (l.startsWith("retract ")) {
      entry(l.slice("retract ".length));
    }
  }
  return out;
}

/** The listed tags that fall inside any retraction, by semver precedence. */
export function retractedVersions(gomod: string, tags: string[]): string[] {
  const rs = parseRetractions(gomod).filter((r) => semver.valid(r.low) && semver.valid(r.high));
  return tags.filter((t) => semver.valid(t) && rs.some((r) => semver.gte(t, r.low) && semver.lte(t, r.high)));
}

/** Best-effort repository for forge-hosted module paths, when the proxy recorded no Origin. */
function forgeRoot(path: string): string | null {
  const m = /^((?:github\.com|gitlab\.com|bitbucket\.org)\/[^/]+\/[^/]+)/.exec(path);
  return m ? `https://${m[1]}` : null;
}

/** Nothing in the proxy's or checksum database's answers names a person; module paths are the identifiers measured. */
export const PERSONAL_DATA: PersonalData[] = [];
