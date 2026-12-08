/**
 * End-to-end flat-file pipeline test (`rank` → `fetch` → `extract` → `aggregate` →
 * `report` → `verify` + exploratory `viz`) and adversarial tamper-detection tests for `verify`.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { useTempDataDir } from "./temp-data.ts";

const TMP = useTempDataDir("pkg-trust-pipeline-");

const { pypiJsonUrl, pypiSimpleUrl } = await import("../src/adapters/pypi/helpers.ts");
const { manifestPath, ResponseCache } = await import("../src/http/cache.ts");
const { HttpClient } = await import("../src/http/client.ts");
const { runAggregate } = await import("../src/pipeline/aggregate/index.ts");
const { runExtract } = await import("../src/pipeline/extract/index.ts");
const { runFetch } = await import("../src/pipeline/fetch/index.ts");
const { RankIncompleteError, runRank } = await import("../src/pipeline/rank/index.ts");
const { aggregatePath, outDir, signalsJsonlGzPath } = await import("../src/pipeline/shared/paths.ts");
const { readGzipJsonl, writeGzipJsonl } = await import("../src/pipeline/shared/files.ts");
const { ensureSnapshot } = await import("../src/pipeline/shared/snapshot.ts");
const { runVerify } = await import("../src/pipeline/verify/index.ts");
const { renderChartsForSnapshot } = await import("../src-unverified/charts/index.ts");
const { renderReportForSnapshot } = await import("../src-unverified/report/index.ts");
import type { FetchFn } from "../src/http/client.ts";
import type { CacheEntry, SignalPoint, SnapshotAggregate } from "../src/types.ts";


const RANKING_URL =
  "https://raw.githubusercontent.com/hugovk/top-pypi-packages/main/top-pypi-packages.json";

const file = (filename: string, uploaded: string, provenance: string | null) => ({
  filename,
  "upload-time": uploaded,
  provenance,
  yanked: false,
});

const ROUTES: Record<string, string> = {
  [RANKING_URL]: JSON.stringify({
    rows: [
      { project: "attested", download_count: 900 },
      { project: "plain", download_count: 500 },
    ],
  }),
  [pypiSimpleUrl("attested")]: JSON.stringify({
    name: "attested",
    versions: ["1.0", "2.0"],
    files: [
      file("attested-1.0.tar.gz", "2023-06-01T00:00:00Z", null),
      file(
        "attested-2.0.tar.gz",
        "2025-02-01T00:00:00Z",
        "https://pypi.org/integrity/attested/2.0/attested-2.0.tar.gz/provenance",
      ),
    ],
  }),
  [pypiJsonUrl("attested")]: JSON.stringify({ info: { version: "2.0" } }),
  "https://pypi.org/integrity/attested/2.0/attested-2.0.tar.gz/provenance": JSON.stringify({
    attestation_bundles: [
      {
        publisher: { kind: "GitHub", repository: "o/attested", workflow: "release.yml" },
        attestations: [
          {
            envelope: {
              statement: Buffer.from(
                JSON.stringify({ predicateType: "https://docs.pypi.org/attestations/publish/v1" }),
              ).toString("base64"),
            },
          },
        ],
      },
    ],
  }),
  [pypiSimpleUrl("plain")]: JSON.stringify({
    name: "plain",
    versions: ["0.9"],
    files: [file("plain-0.9.tar.gz", "2022-01-01T00:00:00Z", null)],
  }),
  [pypiJsonUrl("plain")]: JSON.stringify({ info: { version: "0.9" } }),
  "https://pypi.org/simple/": JSON.stringify({
    projects: ["attested", "plain", "Fresh_Pkg", "ancient"].map((name) => ({ name })),
  }),
  [pypiSimpleUrl("fresh-pkg")]: JSON.stringify({
    name: "fresh-pkg",
    versions: ["3.0"],
    files: [file("fresh_pkg-3.0.tar.gz", "2026-03-01T00:00:00Z", null)],
  }),
  [pypiJsonUrl("fresh-pkg")]: JSON.stringify({ info: { version: "3.0" } }),
  [pypiSimpleUrl("ancient")]: JSON.stringify({
    name: "ancient",
    versions: ["0.1"],
    files: [file("ancient-0.1.tar.gz", "2015-01-01T00:00:00Z", null)],
  }),
};

const mockFetch: FetchFn = async (req) => {
  const body = ROUTES[req.url];
  return body === undefined ? new Response(null, { status: 404 }) : new Response(body);
};

describe("end-to-end pipeline + independent verify", () => {
  beforeEach(() => {
    for (const sub of ["cache", "snapshots", "rankings", "names", "out"]) {
      rmSync(join(TMP, sub), { recursive: true, force: true });
    }
  });

  test("runs top + random layers end-to-end, passes independent verify, and renders viz charts separately", async () => {
    const snap = "20261025-0000Z";
    await ensureSnapshot(snap, {
      asOf: "2026-10-25T00:00:00.000Z",
      seed: "fixed-seed",
      topN: 2,
      randomN: 5,
      ecosystems: ["pypi"],
    });

    const http = new HttpClient({
      fetch: mockFetch,
      cache: new ResponseCache(snap),
    });

    const topRanked = await runRank({ ecosystems: ["pypi"], n: 2, snapshotId: snap, layer: "top", http });
    const randRanked = await runRank({
      ecosystems: ["pypi"],
      n: 5,
      snapshotId: snap,
      layer: "random",
      seed: "fixed-seed",
      http,
    });
    expect(topRanked[0]).toMatchObject({ count: 2 });
    // Only `attested` (2025) and `fresh-pkg` (2026) are active in the 36m window
    expect(randRanked[0]).toMatchObject({ count: 2 });

    // Re-running rank offline with the same seed and n reuses stored rankings
    const offlineHttp = new HttpClient({
      cache: new ResponseCache(snap),
      fetch: () => Promise.reject(new Error("offline")),
      maxRetries: 0,
    });
    expect(
      (await runRank({ ecosystems: ["pypi"], n: 2, snapshotId: snap, layer: "top", http: offlineHttp }))[0]?.reused,
    ).toBe(true);
    expect(
      (
        await runRank({
          ecosystems: ["pypi"],
          n: 5,
          snapshotId: snap,
          layer: "random",
          seed: "fixed-seed",
          http: offlineHttp,
        })
      )[0]?.reused,
    ).toBe(true);

    // Fetch unique union of packages (attested, fresh-pkg, plain = 3 packages)
    const fetched = await runFetch({ ecosystems: ["pypi"], snapshotId: snap, http });
    expect(fetched[0]).toMatchObject({ attempted: 3, succeeded: 3, failed: 0 });

    // Extract offline (poison globalThis.fetch to prove zero network access)
    const origFetch = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error("network forbidden during extract");
    }) as unknown as typeof fetch;
    let extracted;
    try {
      extracted = await runExtract({
        ecosystems: ["pypi"],
        snapshotId: snap,
        cache: new ResponseCache(snap),
      });
    } finally {
      globalThis.fetch = origFetch;
    }
    expect(extracted[0]).toMatchObject({ packages: 3, extracted: 3, failed: 0 });

    const agg = await runAggregate(snap);
    expect(agg.overlap).toEqual([{ ecosystem: "pypi", top: 2, random: 2, both: 1 }]);
    expect(agg.layers.top!.matrix.find((c) => c.signal === "trusted_publishing")).toMatchObject({
      n: 2,
      t: 1,
      f: 0,
      u: 1,
      availability: "inferred",
    });
    expect(agg.layers.top!.matrix.find((c) => c.signal === "signed")).toMatchObject({
      n: 2,
      t: 1,
      f: 1,
      u: 0,
    });

    const report = await renderReportForSnapshot(snap, TMP);
    expect(report.files).toEqual(expect.arrayContaining(["paper.md", "summary.md", "layers.csv", "requests.json"]));
    const paperMd = await Bun.file(join(outDir(snap), "paper.md")).text();
    expect(paperMd).toContain("Trusted publishing");
    expect(paperMd).not.toMatch(/Post-quantum|CycloneDX|OSV|Threat coverage/i);
    expect(await Bun.file(join(outDir(snap), "paper", "adoption.csv")).exists()).toBe(true);
    expect(await Bun.file(join(outDir(snap), "paper", "coverage.csv")).exists()).toBe(false);

    // Independent verification must pass with zero errors!
    const ver = await runVerify({ snapshotId: snap });
    expect(ver.errors).toEqual([]);
    expect(ver.passed).toBe(true);
    expect(ver.counts.uniqueResponsesVerified).toBeGreaterThan(0);
    expect(ver.counts.schemasValidated).toBeGreaterThan(0);
    expect(ver.counts.fieldTraces).toBeGreaterThan(0);

    // Exploratory charts render strictly from aggregate.json into charts/*.svg
    const charts = await renderChartsForSnapshot(snap, TMP);
    expect(charts).toEqual(
      expect.arrayContaining(["matrix-top.svg", "matrix-random.svg", "layers.svg", "downgrades.svg"]),
    );
    for (const c of charts) {
      const svg = await Bun.file(join(outDir(snap), "charts", c)).text();
      expect(svg).toStartWith("<svg");
    }
  });

  test("verify catches tampered cache bytes, tampered trace values, and tampered aggregates", async () => {
    const snap = "20261025-0001Z";
    await ensureSnapshot(snap, {
      asOf: "2026-10-25T00:00:00.000Z",
      topN: 2,
      ecosystems: ["pypi"],
    });
    const http = new HttpClient({ fetch: mockFetch, cache: new ResponseCache(snap) });
    await runRank({ ecosystems: ["pypi"], n: 2, snapshotId: snap, http });
    await runFetch({ ecosystems: ["pypi"], snapshotId: snap, http });
    await runExtract({ ecosystems: ["pypi"], snapshotId: snap, cache: new ResponseCache(snap) });
    await runAggregate(snap);

    expect((await runVerify({ snapshotId: snap })).passed).toBe(true);

    // 1. Mutate a trace.value in signals.jsonl.gz -> field value mismatch
    const origSignals = await readGzipJsonl<SignalPoint>(signalsJsonlGzPath(snap));
    const mutatedSignals = structuredClone(origSignals);
    const target = mutatedSignals.find((s) => s.traces.length > 0)!;
    target.traces[0]!.value = "__tampered__";
    await writeGzipJsonl(signalsJsonlGzPath(snap), mutatedSignals);

    const badTrace = await runVerify({ snapshotId: snap });
    expect(badTrace.passed).toBe(false);
    expect(badTrace.errors.some((e) => e.includes("field value mismatch"))).toBe(true);

    // 1b. Flip a SignalPoint.value while leaving its traces valid -> rule re-derivation mismatch
    const badRuleSignals = structuredClone(origSignals);
    const signedRow = badRuleSignals.find((s) => s.signal === "signed" && s.value === "false")!;
    signedRow.value = "true";
    await writeGzipJsonl(signalsJsonlGzPath(snap), badRuleSignals);

    const badRule = await runVerify({ snapshotId: snap });
    expect(badRule.passed).toBe(false);
    expect(badRule.errors.some((e) => e.includes("rule re-derivation mismatch"))).toBe(true);
    await writeGzipJsonl(signalsJsonlGzPath(snap), origSignals);

    // 2. Mutate aggregate.json cell count -> matrix mismatch
    const origAgg = (await Bun.file(aggregatePath(snap)).json()) as SnapshotAggregate;
    const mutatedAgg = structuredClone(origAgg);
    mutatedAgg.layers.top!.matrix[0]!.t = 999;
    await Bun.write(aggregatePath(snap), JSON.stringify(mutatedAgg));

    const badAgg = await runVerify({ snapshotId: snap });
    expect(badAgg.passed).toBe(false);
    expect(badAgg.errors.some((e) => e.includes("matrix"))).toBe(true);
    await Bun.write(aggregatePath(snap), JSON.stringify(origAgg));

    // 3. Corrupt a cached .json.gz payload on disk -> SHA-256 mismatch
    const manifestEntries = (await Bun.file(manifestPath(snap)).text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as CacheEntry);
    const tracedKey = origSignals.flatMap((s) => s.traces)[0]!.cacheKey;
    const entry = manifestEntries.find((e) => e.url === tracedKey)!;
    await Bun.write(entry.path, Bun.gzipSync(new TextEncoder().encode('{"corrupted":true}')));

    const badSha = await runVerify({ snapshotId: snap });
    expect(badSha.passed).toBe(false);
    expect(badSha.errors.some((e) => e.includes("SHA-256 mismatch on disk"))).toBe(true);
  });

  test("verify catches dropped or duplicated rows, a forged trust level, a misdirected witness, and a missing paper table", async () => {
    const snap = "20261025-0003Z";
    await ensureSnapshot(snap, { asOf: "2026-10-25T00:00:00.000Z", topN: 2, ecosystems: ["pypi"] });
    const http = new HttpClient({ fetch: mockFetch, cache: new ResponseCache(snap) });
    await runRank({ ecosystems: ["pypi"], n: 2, snapshotId: snap, http });
    await runFetch({ ecosystems: ["pypi"], snapshotId: snap, http });
    await runExtract({ ecosystems: ["pypi"], snapshotId: snap, cache: new ResponseCache(snap) });
    await runAggregate(snap);
    expect((await runVerify({ snapshotId: snap })).passed).toBe(true);

    const origSignals = await readGzipJsonl<SignalPoint>(signalsJsonlGzPath(snap));
    const origAgg = (await Bun.file(aggregatePath(snap)).json()) as SnapshotAggregate;
    const failsWith = async (fragment: string) => {
      const rep = await runVerify({ snapshotId: snap });
      expect(rep.passed).toBe(false);
      expect([fragment, rep.errors.some((e) => e.includes(fragment))]).toEqual([fragment, true]);
    };
    const withSignals = async (rows: SignalPoint[], fragment: string) => {
      await writeGzipJsonl(signalsJsonlGzPath(snap), rows);
      await failsWith(fragment);
      await writeGzipJsonl(signalsJsonlGzPath(snap), origSignals);
    };
    const withAggregate = async (edit: (a: SnapshotAggregate) => void, fragment: string) => {
      const agg = structuredClone(origAgg);
      edit(agg);
      await Bun.write(aggregatePath(snap), JSON.stringify(agg));
      await failsWith(fragment);
      await Bun.write(aggregatePath(snap), JSON.stringify(origAgg));
    };

    // A duplicated signal row, and a dropped one.
    await withSignals([...origSignals, origSignals[0]!], "duplicate signal");
    const latestSigned = origSignals.findIndex((s) => s.isLatest && s.signal === "signed");
    await withSignals(origSignals.filter((_, i) => i !== latestSigned), "latest release lacks signed");

    // A trust level edited on its own: the latest release's own signals disagree with it.
    const forged = structuredClone(origSignals);
    const dg = forged.find((s) => s.signal === "trust_downgrade")!;
    dg.details = { ...dg.details, latestLevel: "trusted_publisher_source" };
    await withSignals(forged, "latest level trusted_publisher_source");

    // A rule's trace pointed at another field of the same response.
    const misdirected = structuredClone(origSignals);
    const signed = misdirected.find((s) => s.ruleId === "pypi.signed.pep740")!;
    signed.traces[0]!.field = "versions";
    await withSignals(misdirected, "rule pypi.signed.pep740 reads pypi.simple_index");

    // Rows dropped from aggregate sections.
    await withAggregate((a) => void (a.layers.top!.series = []), "series top: missing row");
    await withAggregate((a) => void (a.layers.top!.activity = []), "activity top: missing row");
    await withAggregate((a) => void (a.layers.top!.coverage[0]!.fetchErrors = 7), "coverage mismatch on top pypi: fetchErrors");

    // The paper table removed.
    const adoption = join(outDir(snap), "paper", "adoption.csv");
    const csv = await Bun.file(adoption).text();
    rmSync(adoption);
    await failsWith("paper/adoption.csv is missing");
    await Bun.write(adoption, csv);
    expect((await runVerify({ snapshotId: snap })).passed).toBe(true);
  });

  test("extract and verify read a cache copied to another folder (--cache)", async () => {
    const snap = "20261025-0004Z";
    await ensureSnapshot(snap, { asOf: "2026-10-25T00:00:00.000Z", topN: 2, ecosystems: ["pypi"] });
    const http = new HttpClient({ fetch: mockFetch, cache: new ResponseCache(snap) });
    await runRank({ ecosystems: ["pypi"], n: 2, snapshotId: snap, http });
    await runFetch({ ecosystems: ["pypi"], snapshotId: snap, http });

    // The manifest names payloads under data/cache/<id>/; the copy lives elsewhere.
    const moved = join(TMP, "moved-cache");
    cpSync(join(TMP, "cache", snap), moved, { recursive: true });
    rmSync(join(TMP, "cache", snap), { recursive: true, force: true });

    await runExtract({ ecosystems: ["pypi"], snapshotId: snap, cache: ResponseCache.at(moved) });
    await runAggregate(snap);
    const rep = await runVerify({ snapshotId: snap, cacheDirOverride: moved });
    expect(rep.errors).toEqual([]);
    expect(rep.counts.uniqueResponsesVerified).toBeGreaterThan(0);
  });

  test("one failing ecosystem in rank throws RankIncompleteError while saving the succeeding one", async () => {
    const snap = "20261025-0002Z";
    const npmDown: FetchFn = (req) =>
      new URL(req.url).host.includes("ecosyste.ms")
        ? Promise.reject(new Error("connection reset"))
        : mockFetch(req);
    const http = new HttpClient({ fetch: npmDown, cache: new ResponseCache(snap), maxRetries: 0 });
    const err = await runRank({ ecosystems: ["npm", "pypi"], n: 2, snapshotId: snap, http }).catch((e) => e);
    expect(err).toBeInstanceOf(RankIncompleteError);
    expect(err.results).toMatchObject([{ ecosystem: "pypi", count: 2 }]);
    expect(err.failures).toMatchObject([{ ecosystem: "npm" }]);
  });
});
