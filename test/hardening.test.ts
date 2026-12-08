/**
 * Edge cases behind fixes from the code review: malformed input that used to loop, read
 * prototype properties, or be silently accepted, plus the small parsing and date rules.
 */

import { describe, expect, test } from "bun:test";
import { useTempDataDir } from "./temp-data.ts";

const TMP = useTempDataDir("pkg-trust-hardening-");

const { flattenCrateVersionPages } = await import("../src/adapters/crates/helpers.ts");
const { npmNoReleaseReason, NPM_NO_RELEASE_LEFT, NPM_NO_VERSIONS } = await import("../src/adapters/npm/helpers.ts");
const { parseRubygemsVersionPageHtml } = await import("../src/adapters/rubygems/helpers.ts");
const { requireHttpsOn, requireQuery, ValidatedResponse } = await import("../src/core/endpoint.ts");
const { addUtcMonths, activityWindowStart } = await import("../src/core/versions.ts");
const { ResponseCache } = await import("../src/http/cache.ts");
const { HostLimiter, defaultRateLimit } = await import("../src/http/limiter.ts");
const { DECODERS } = await import("../src/pipeline/verify/decoders.ts");
const { parseFieldPathSegments, resolveFieldIndependent } = await import("../src/pipeline/verify/fields.ts");
const Ajv2020 = (await import("ajv/dist/2020.js")).default;

describe("verifier decoders and field paths", () => {
  test("a DER length with its top bit set ends the walk instead of looping", () => {
    // SEQUENCE { SEQUENCE with a 4-byte length 0x80000000 }: `<< 8` made that negative.
    const der = Uint8Array.from([0x30, 0x08, 0x30, 0x84, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00]);
    expect(DECODERS.fulcio!(Buffer.from(der).toString("base64"))).toBeNull();
  });

  test("field paths: own properties only, numeric indices only, decoder needs a key", () => {
    const errors: string[] = [];
    const resolve = (data: unknown, field: string) =>
      resolveFieldIndependent(data, 200, field, "e", new Map(), new Ajv2020(), (m) => errors.push(m), () => {});
    expect(resolve({ a: 1 }, "constructor")).toBeNull();
    expect(resolve({ a: { b: 2 } }, "a.b")).toBe(2);
    expect(() => parseFieldPathSegments("files[abc]")).toThrow("malformed field path");
    expect(() => parseFieldPathSegments("files[]")).toThrow("malformed field path");
    expect(parseFieldPathSegments('files[3]["x"]')).toEqual(["files", 3, "x"]);
    expect(resolve({ cert: "AAAA" }, "cert#fulcioX")).toBeNull();
    expect(errors.some((e) => e.includes("malformed decoder field"))).toBe(true);
  });

  test("the adapter's field reader never resolves prototype properties", () => {
    const r = new ValidatedResponse("e", "k", 200, "s", { a: 1 });
    expect(r.field("constructor").value).toBeUndefined();
    expect(r.field("a").value).toBe(1);
  });
});

describe("URLs read from responses", () => {
  test("must be HTTPS on the endpoint's host; queries must start with ?", () => {
    expect(requireHttpsOn("https://pypi.org/integrity/x/1/f/provenance", "pypi.org", "e")).toContain("pypi.org");
    expect(() => requireHttpsOn("http://pypi.org/x", "pypi.org", "e")).toThrow("refusing");
    expect(() => requireHttpsOn("https://evil.example/x", "pypi.org", "e")).toThrow("refusing");
    expect(() => requireHttpsOn("not a url", "pypi.org", "e")).toThrow("not a URL");
    expect(requireQuery("?page=2&per_page=100", "e")).toBe("?page=2&per_page=100");
    expect(requireQuery("", "e")).toBe("");
    expect(() => requireQuery("/../../users", "e")).toThrow("refusing");
  });
});

describe("adapter parsing", () => {
  test("crates.io versions listed on two pages are kept once", () => {
    const page = (nums: string[]) =>
      new ValidatedResponse("crates.versions_page", "k", 200, "s", {
        versions: nums.map((num) => ({ num, created_at: "2025-01-01T00:00:00Z", yanked: false })),
      }) as never;
    const records = flattenCrateVersionPages([page(["1.2.0", "1.1.0"]), page(["1.1.0", "1.0.0"])]);
    expect(records.map((r) => r.version)).toEqual(["1.2.0", "1.1.0", "1.0.0"]);
  });

  test("RubyGems trusted-publisher titles decode every HTML entity, as the verifier's DOM does", () => {
    const html = `<h3>Pushed by</h3><img alt="GitHub" title="o/r &quot;release&quot; &#39;x&#39; &amp;&lt;y&gt;"><h3>Authors</h3>`;
    expect(parseRubygemsVersionPageHtml(html).pushedBy).toEqual({
      kind: "trusted_publisher",
      name: `o/r "release" 'x' &<y>`,
    });
  });

  test("an empty npm version map is not mistaken for a removed package", () => {
    expect(npmNoReleaseReason([])).toBe(NPM_NO_VERSIONS);
    expect(npmNoReleaseReason(["0.0.1-security"])).toBe(NPM_NO_RELEASE_LEFT);
    expect(npmNoReleaseReason(["0.0.1-security", "1.0.0"])).toBeNull();
  });
});

describe("dates", () => {
  test("month arithmetic clamps to the month's last day", () => {
    expect(addUtcMonths(new Date("2028-02-29T12:00:00Z"), -36).toISOString()).toBe("2025-02-28T12:00:00.000Z");
    expect(addUtcMonths(new Date("2023-10-31T00:00:00Z"), 1).toISOString()).toBe("2023-11-30T00:00:00.000Z");
    expect(activityWindowStart(new Date("2026-10-25T18:32:16.601Z")).toISOString()).toBe("2023-10-25T18:32:16.601Z");
  });
});

describe("rate limiting and the cache", () => {
  test("giving up on a host answering Retry-After: 0 holds for a first-block length", () => {
    // Negative patience: the very first block is already past it, so the limiter gives up at once.
    const l = new HostLimiter("h", { rps: 10, concurrency: 1 }, { ...defaultRateLimit(), patienceMs: -1, firstBlockMs: 60_000 });
    l.observe(429, "0"); // a block ending now: before the fix, `givenUp` was false right away
    expect(l.givenUp).toBe(true);
  });

  test("a manifest line corrupted mid-file is an error; a truncated last line is skipped", async () => {
    const cache = new ResponseCache("corrupt");
    const entry = await cache.put({ url: "https://x/a", body: "{}", httpStatus: 200, ecosystem: "npm", package: "a" });
    const manifest = `${cache.dir}/manifest.jsonl`;
    await Bun.write(manifest, `${JSON.stringify(entry)}\n{"url":"https://x/b"`);
    const truncated = new ResponseCache("corrupt");
    expect((await truncated.get("https://x/a"))?.body).toBe("{}");

    await Bun.write(manifest, `{"url":\n${JSON.stringify(entry)}\n`);
    await expect(new ResponseCache("corrupt").load()).rejects.toThrow("corrupt line 1");
  });

  test("a put before the manifest finished loading is not replaced by the older line", async () => {
    const first = new ResponseCache("race");
    await first.put({ url: "https://x/a", body: "old", httpStatus: 200, ecosystem: "npm", package: "a" });
    await first.flush();
    const cache = new ResponseCache("race");
    await cache.put({ url: "https://x/a", body: "new", httpStatus: 200, ecosystem: "npm", package: "a" });
    expect((await cache.get("https://x/a"))?.body).toBe("new");
    expect(TMP.length).toBeGreaterThan(0);
  });
});
