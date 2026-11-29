/**
 * Guards against re-running a stage silently changing a finished snapshot: sample sizes fall back
 * to the snapshot's config.
 */

import { describe, expect, test } from "bun:test";
import { useTempDataDir } from "./temp-data.ts";

useTempDataDir("pkg-trust-snapshot-");

const { DEFAULT_TOP_N, ensureSnapshot, resolveSampleSize } = await import(
  "../src/pipeline/shared/snapshot.ts"
);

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
