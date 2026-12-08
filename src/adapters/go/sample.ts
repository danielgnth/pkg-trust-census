/**
 * Go samples: the top layer from ecosyste.ms by dependents (`rankTop`), and the random layer
 * (`drawSource`) from every module index.golang.org lists in the activity window, checked
 * against proxy.golang.org `.info` times for its tagged candidate versions.
 */

import semver from "semver";
import {
  activityWindowStart,
  type Activity,
  type DrawContext,
  type DrawPort,
  type DrawSource,
  type PartStore,
} from "../../core/draw.ts";
import { readLines } from "../../core/dump.ts";
import type { EndpointPort } from "../../core/endpoint.ts";
import { isSemverPrerelease, newestBefore } from "../../core/versions.ts";
import { rankFromEcosystems } from "../../providers/ecosystems-ms.ts";
import type { BulkFile, Candidate } from "../../types.ts";
import { goLatest, goVersionInfo } from "./endpoints.ts";
import { normalizeGoTime } from "./helpers.ts";

export async function rankTop(n: number, port: EndpointPort): Promise<Candidate[]> {
  const rows = await rankFromEcosystems(port, {
    ecosystem: "go",
    registry: "proxy.golang.org",
    sort: "dependent_packages_count",
    n,
    accept: (r) => r.dependent_packages_count != null,
  });
  return rows
    .map((r, i) => ({
      ecosystem: "go",
      name: r.name,
      layer: "top",
      rank: i + 1,
      rankFrame: "dependents",
      downloadCount: null,
      dependentCount: r.dependent_packages_count,
    }));
}

export const drawSource: DrawSource = {
  ecosystem: "go",
  async nameList(port, ctx) {
    const file = await crawlGoIndex(port, ctx);
    const index = await port.derived(file, `candidates-${ctx.asOf.toISOString()}`, () =>
      goIndexCandidates(port.read(file), ctx.asOf),
    );
    const candidates = new Map(index.candidates);
    return {
      names: index.names,
      files: [file],
      method: "index.golang.org over the activity window; release dates from proxy.golang.org .info",
      activity: (name, p, c) => goActivity(name, candidates.get(name), p, c),
    };
  },
};

const GO_INDEX = "https://index.golang.org/index";
const GO_PAGE = 2000;

/** The module index over the activity window, crawled one month per part so a restart resumes. */
async function crawlGoIndex(port: DrawPort, ctx: DrawContext): Promise<BulkFile> {
  const since = activityWindowStart(ctx.asOf);
  const url = `${GO_INDEX}?since=${since.toISOString()} (pages of ${GO_PAGE}, cut at ${ctx.asOf.toISOString()})`;
  return port.assemble("go-index.jsonl", url, async (parts) => {
    const months: Array<{ from: Date; to: Date; last: boolean }> = [];
    for (let from = since; from < ctx.asOf; ) {
      const next = new Date(from);
      next.setUTCMonth(next.getUTCMonth() + 1);
      const last = next >= ctx.asOf;
      months.push({ from, to: last ? ctx.asOf : next, last });
      from = next;
    }
    const files = months.map((_, i) => `${String(i).padStart(2, "0")}.jsonl`);
    const share = months.map(() => 0);
    const report = (i: number, cursor: string, done: boolean) => {
      const { from, to } = months[i]!;
      share[i] = done
        ? 1
        : Math.min(1, Math.max(0, (Date.parse(cursor) - from.getTime()) / (to.getTime() - from.getTime())));
      const finished = share.filter((s) => s === 1).length;
      const pct = Math.round((share.reduce((a, s) => a + s, 0) / months.length) * 100);
      ctx.progress?.(`[go] index.golang.org: ${finished}/${months.length} months crawled, ${pct}% of the window`);
    };
    await Promise.all(
      months.map((m, i) =>
        crawlGoMonth(port, parts, m.from, m.to, m.last, files[i]!, (cursor, done) => report(i, cursor, done)),
      ),
    );
    return files;
  });
}

async function crawlGoMonth(
  port: DrawPort,
  parts: PartStore,
  from: Date,
  to: Date,
  inclusive: boolean,
  file: string,
  onPage?: (cursor: string, done: boolean) => void,
): Promise<void> {
  const cursorPart = `${file}.cursor`;
  let state = (await parts.readJson<{ cursor: string; atCursor: string[]; done: boolean }>(cursorPart)) ?? {
    cursor: from.toISOString(),
    atCursor: [] as string[],
    done: false,
  };
  onPage?.(state.cursor, state.done);
  const end = to.getTime();
  while (!state.done) {
    const body = await port.text(`${GO_INDEX}?since=${state.cursor}&limit=${GO_PAGE}`);
    const page = body
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { Path: string; Version: string; Timestamp: string });
    let done = page.length < GO_PAGE;
    let cursor = state.cursor;
    let atCursor = new Set(state.atCursor);
    const lines: string[] = [];
    for (const e of page) {
      const t = Date.parse(e.Timestamp);
      if (t > end || (t === end && !inclusive)) {
        done = true;
        break;
      }
      const key = `${e.Path}@${e.Version}`;
      if (e.Timestamp === state.cursor && state.atCursor.includes(key)) continue;
      if (e.Timestamp !== cursor) {
        cursor = e.Timestamp;
        atCursor = new Set();
      }
      atCursor.add(key);
      lines.push(JSON.stringify({ Path: e.Path, Version: e.Version, Timestamp: e.Timestamp }) + "\n");
    }
    if (!done && cursor === state.cursor && lines.length === 0) {
      throw new Error(`index.golang.org: more than ${GO_PAGE} versions at ${cursor}`);
    }
    if (lines.length) await parts.append(file, lines.join(""));
    state = { cursor, atCursor: [...atCursor], done };
    await parts.writeJson(cursorPart, state);
    onPage?.(state.cursor, state.done);
  }
  await parts.ensure(file);
}

const PSEUDO =
  /^v[0-9]+\.(0\.0-|\d+\.\d+-([^+]*\.)?0\.)\d{14}-[A-Za-z0-9]+(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

export function isPseudoVersion(v: string): boolean {
  return PSEUDO.test(v);
}

export interface GoIndexCandidates {
  names: string[];
  candidates: Array<[string, string[]]>;
}

function compareGoVersions(a: string, b: string): number {
  const va = semver.valid(a);
  const vb = semver.valid(b);
  if (va && vb) return semver.compare(va, vb);
  if (va) return 1;
  if (vb) return -1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Every module in the index file's bytes, with the tagged versions worth an activity check. */
export async function goIndexCandidates(index: AsyncIterable<Uint8Array>, asOf: Date): Promise<GoIndexCandidates> {
  const modules = new Set<string>();
  const highest = new Map<string, string>();
  const highestStable = new Map<string, string>();
  const lastIndexed = new Map<string, { version: string; ts: number }>();
  const cutoff = asOf.getTime();
  for await (const line of readLines(index)) {
    if (!line) continue;
    const e = JSON.parse(line) as { Path: string; Version: string; Timestamp: string };
    modules.add(e.Path);
    if (isPseudoVersion(e.Version)) continue;
    const ts = Date.parse(e.Timestamp);
    if (!Number.isFinite(ts) || ts > cutoff) continue;
    const curH = highest.get(e.Path);
    if (!curH || compareGoVersions(e.Version, curH) > 0) highest.set(e.Path, e.Version);
    if (semver.valid(e.Version) && !isSemverPrerelease(e.Version)) {
      const curS = highestStable.get(e.Path);
      if (!curS || compareGoVersions(e.Version, curS) > 0) highestStable.set(e.Path, e.Version);
    }
    const curL = lastIndexed.get(e.Path);
    if (!curL || ts >= curL.ts) lastIndexed.set(e.Path, { version: e.Version, ts });
  }
  const candidates: Array<[string, string[]]> = [];
  for (const [mod, h] of highest) {
    const tags = [
      ...new Set(
        [h, highestStable.get(mod), lastIndexed.get(mod)?.version].filter((v): v is string =>
          Boolean(v),
        ),
      ),
    ];
    candidates.push([mod, tags]);
  }
  return { names: [...modules], candidates };
}

export async function goActivity(
  name: string,
  candidateTags: readonly string[] | undefined,
  port: DrawPort,
  ctx: DrawContext,
): Promise<Activity> {
  if (!candidateTags || candidateTags.length === 0) {
    return { latestRelease: null, reason: "only pseudo-versions in the window" };
  }
  const pctx = { ecosystem: "go" as const, package: name };
  const since = activityWindowStart(ctx.asOf).getTime();
  let best: string | null = null;
  let anyServed = false;
  const checked = new Set<string>();
  const record = (version: string, time: string | undefined) => {
    checked.add(version);
    if (isPseudoVersion(version)) return;
    best = newestBefore([best, normalizeGoTime(time)], ctx.asOf);
  };

  const latest = await port.endpoints.read(goLatest, { modulePath: name }, pctx);
  if (latest.ok && latest.data) {
    anyServed = true;
    record(latest.data.Version, latest.data.Time);
    if (best && Date.parse(best) >= since) return { latestRelease: best };
  }

  for (const v of candidateTags) {
    if (checked.has(v)) continue;
    const info = await port.endpoints.read(goVersionInfo, { modulePath: name, version: v }, pctx);
    if (info.ok && info.data) {
      anyServed = true;
      record(v, info.data.Time);
      if (best && Date.parse(best) >= since) return { latestRelease: best };
    }
  }

  if (!anyServed) return { latestRelease: null, missing: "not served by proxy.golang.org" };
  return { latestRelease: best };
}
