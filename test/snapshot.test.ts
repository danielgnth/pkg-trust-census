/**
 * Guards against re-running a stage silently changing a finished snapshot: sample sizes fall back
 * to the snapshot's config, and the `--depsdev` oracle stays deterministic while it runs its
 * requests concurrently.
 */

import { describe, expect, test } from "bun:test";
import { useTempDataDir } from "./temp-data.ts";

useTempDataDir("pkg-trust-snapshot-");

const { HttpClient } = await import("../src/http/client.ts");
const { ResponseCache } = await import("../src/http/cache.ts");
const { DEFAULT_TOP_N, ensureSnapshot, resolveSampleSize } = await import(
  "../src/pipeline/shared/snapshot.ts"
);
const { depsdevOracle } = await import("../src/pipeline/verify/depsdev-oracle.ts");
import type { FetchFn } from "../src/http/client.ts";
import type { PackageRecord, SignalPoint } from "../src/types.ts";

describe("resolveSampleSize", () => {
  test("an existing snapshot keeps its stored sizes when the flag is left out", async () => {
    await ensureSnapshot("20990101-0000Z", { topN: 500, randomN: 1000 });
    expect(await resolveSampleSize(undefined, "20990101-0000Z", "top")).toBe(500);
    expect(await resolveSampleSize(undefined, "20990101-0000Z", "random")).toBe(1000);
  });

  test("a new snapshot defaults to the top-N default and no random layer", async () => {
    expect(await resolveSampleSize(undefined, "20990102-0000Z", "top")).toBe(DEFAULT_TOP_N);
    expect(await resolveSampleSize(undefined, "20990102-0000Z", "random")).toBe(0);
  });

  test("an explicit flag wins and is validated", async () => {
    expect(await resolveSampleSize("7", "20990101-0000Z", "top")).toBe(7);
    expect(await resolveSampleSize("0", "20990101-0000Z", "random", "--random")).toBe(0);
    await expect(resolveSampleSize("0", "20990101-0000Z", "top")).rejects.toThrow("--n must be a positive integer");
    await expect(resolveSampleSize("x", "20990101-0000Z", "random", "--random")).rejects.toThrow(
      "--random must be a non-negative integer",
    );
  });
});

describe("depsdev oracle", () => {
  const names = Array.from({ length: 24 }, (_, i) => `pkg${String(i).padStart(2, "0")}`);
  const packages: PackageRecord[] = names.map((name) => ({
    ecosystem: "pypi",
    package: name,
    layers: ["top"],
    topRank: 1,
    randomRank: null,
    topRankFrame: null,
    downloadCount: null,
    dependentCount: null,
    latestVersion: "1.0",
    latestPublishDate: null,
    keptVersionCount: 1,
    notPackage: null,
    fetchError: null,
    extractError: null,
  }));
  // Even packages carry our Sigstore evidence; every third one is attested on deps.dev.
  const signals = names.map(
    (name, i) =>
      ({
        ecosystem: "pypi",
        package: name,
        version: "1.0",
        scope: "release",
        isLatest: true,
        signal: "source_named",
        details: { hasSignedBundle: i % 2 === 0 },
      }) as unknown as SignalPoint,
  );

  test("issues requests concurrently but reports in package order", async () => {
    let inFlight = 0;
    let peak = 0;
    const fetch: FetchFn = async (request) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      const name = decodeURIComponent(new URL(request.url).pathname.split("/")[5]!);
      const i = names.indexOf(name);
      // Later packages answer first, so arrival order is the reverse of package order.
      await Bun.sleep(5 * (names.length - i));
      inFlight--;
      if (i === names.length - 1) return new Response("{}", { status: 404 });
      const attestations = i % 3 === 0 ? [{ verified: true, sourceRepository: "r", commit: "c" }] : [];
      return new Response(JSON.stringify({ attestations }), { status: 200 });
    };
    const http = new HttpClient({
      cache: new ResponseCache("depsdev-oracle-test"),
      fetch,
      policies: { "api.deps.dev": { rps: 1000, concurrency: 8 } },
    });

    const check = await depsdevOracle(http)(packages, signals);

    expect(peak).toBeGreaterThan(1);
    const [row] = check.rows;
    expect(row).toMatchObject({ ecosystem: "pypi", releasesChecked: 24, oursAttested: 12, notInDepsdev: 1 });
    // pkg00..pkg22 answer (pkg23 is a 404): attested on deps.dev = multiples of 3.
    expect(row!.depsdevAttested).toBe(8);
    expect(row!.agreedBoth).toBe(4);
    const expected: string[] = [];
    for (const [i, name] of names.slice(0, -1).entries()) {
      const ours = i % 2 === 0;
      const theirs = i % 3 === 0;
      if (ours && !theirs) expected.push(`pypi ${name}@1.0: ours attested, deps.dev none`);
      if (!ours && theirs) expected.push(`pypi ${name}@1.0: deps.dev attested, ours none`);
    }
    expect(check.disagreements).toEqual(expected);
  });
});
