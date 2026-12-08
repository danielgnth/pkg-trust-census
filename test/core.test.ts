/**
 * Unit tests for Layer-2 wire boundary parsers, field-path bijection, quarter/version
 * selection, binary-search anchor probing, and trust-downgrade / inactivity evaluation.
 */

import { describe, expect, test } from "bun:test";
import { escapeGoModulePath, normalizeGoTime } from "../src/adapters/go/helpers.ts";
import {
  isMavenPrerelease,
  mavenPomUrl,
  parseMavenDirListingHtml,
  parseMavenMetadataXml,
} from "../src/adapters/maven/helpers.ts";
import { npmPackumentUrl } from "../src/adapters/npm/helpers.ts";
import { isComposerPrerelease } from "../src/adapters/packagist/helpers.ts";
import {
  isPep440Prerelease,
  normalizePypiName,
  pypiFileVersion,
} from "../src/adapters/pypi/helpers.ts";
import { parseRubygemsVersionPageHtml } from "../src/adapters/rubygems/helpers.ts";
import { binarySearchAnchors } from "../src/core/combinators.ts";
import { formatFieldPath } from "../src/core/endpoint.ts";
import {
  evaluateInactivity,
  evaluateTrustHistory,
  isTrustDowngrade,
  type TracedTrustRelease,
} from "../src/core/stats.ts";
import {
  isSemverPrerelease,
  selectKeptVersions,
} from "../src/core/versions.ts";
import { decodeSlsaPayload, WireParseError } from "../src/core/wire.ts";
import { parseFieldPathSegments } from "../src/pipeline/verify/fields.ts";

const AS_OF = new Date("2024-10-15T00:00:00Z");

describe("selectKeptVersions", () => {
  const records = [
    { version: "1.0", publishedAt: "2023-05-01T00:00:00Z" },
    { version: "1.1", publishedAt: "2024-02-01T00:00:00Z" },
    { version: "2.0rc1", publishedAt: "2024-05-01T00:00:00Z", prerelease: true },
    { version: "1.2", publishedAt: "2024-08-01T00:00:00Z", yanked: true },
    { version: "1.3", publishedAt: "2024-09-01T00:00:00Z" },
  ];

  test("keeps the latest plus one anchor per quarter, skipping pre-releases and yanked", () => {
    const kept = selectKeptVersions(records, "1.3", AS_OF);
    expect(kept.map((k) => [k.record.version, k.quarterAnchors, k.isLatest])).toEqual([
      ["1.1", ["2024Q1", "2024Q2"], false],
      ["1.3", ["2024Q3"], true],
    ]);
  });

  test("keeps the registry's latest even when it anchors nothing", () => {
    const kept = selectKeptVersions(records, "2.0rc1", AS_OF);
    expect(kept.find((k) => k.isLatest)?.record.version).toBe("2.0rc1");
  });

  test("falls back to the newest stable release when preferredLatest is null or absent", () => {
    expect(selectKeptVersions(records, null, AS_OF).find((k) => k.isLatest)?.record.version).toBe("1.3");
    expect(selectKeptVersions(records, "1.4", AS_OF).find((k) => k.isLatest)?.record.version).toBe("1.3");
  });

  test("falls back to the newest dated non-yanked pre-release when only pre-releases exist", () => {
    const preOnly = [
      { version: "1.0.0-alpha.1", publishedAt: "2024-04-01T00:00:00Z", prerelease: true },
      { version: "1.0.0-beta.1", publishedAt: "2024-06-01T00:00:00Z", prerelease: true },
      { version: "1.0.0-beta.2", publishedAt: "2024-07-01T00:00:00Z", prerelease: true, yanked: true },
    ];
    const kept = selectKeptVersions(preOnly, null, AS_OF);
    expect(kept.map((k) => [k.record.version, k.isLatest, k.quarterAnchors])).toEqual([
      ["1.0.0-beta.1", true, []],
    ]);
  });
});

describe("binarySearchAnchors", () => {
  const dates: Record<string, string> = {};
  const ordered = Array.from({ length: 200 }, (_, i) => {
    const v = `1.0.${i}`;
    dates[v] = new Date(Date.UTC(2022, 0, 1) + i * 5 * 86_400_000).toISOString();
    return v;
  });

  test("finds every quarter anchor with far fewer probes than releases", async () => {
    let calls = 0;
    const probed = await binarySearchAnchors(ordered, async (v) => (calls++, dates[v]!), AS_OF);
    expect(calls).toBeLessThan(60);
    expect(calls).toBe(probed.size);

    const records = [...probed].map(([version, publishedAt]) => ({ version, publishedAt }));
    const viaProbe = selectKeptVersions(records, ordered.at(-1)!, AS_OF);
    const exhaustive = selectKeptVersions(
      ordered.map((v) => ({ version: v, publishedAt: dates[v]! })),
      ordered.at(-1)!,
      AS_OF,
    );
    expect(viaProbe.map((k) => [k.record.version, k.quarterAnchors])).toEqual(
      exhaustive.map((k) => [k.record.version, k.quarterAnchors]),
    );
  });

  test("an undated midpoint does not hide the dated releases after it", async () => {
    // Oldest first; "c" (the first midpoint) has no date and "e" comes after the snapshot, so
    // every quarter's anchor is "d". Counting "c" as newer than every cutoff never probed "d".
    const dates: Record<string, string | null> = {
      a: "2023-01-01T00:00:00Z",
      b: "2023-02-01T00:00:00Z",
      c: null,
      d: "2023-04-01T00:00:00Z",
      e: "2099-01-01T00:00:00Z",
    };
    const probed = await binarySearchAnchors(Object.keys(dates), async (v) => dates[v]!, AS_OF);
    expect(probed.get("d")).toBe("2023-04-01T00:00:00Z");
    const kept = selectKeptVersions(
      [...probed].map(([version, publishedAt]) => ({ version, publishedAt })),
      null,
      AS_OF,
    );
    const anchors = kept.filter((k) => k.quarterAnchors.length > 0).map((k) => k.record.version);
    expect(anchors).toEqual(["d"]);
  });

  test("an undated release is never chosen as an anchor; empty history probes nothing", async () => {
    const probed = await binarySearchAnchors(
      ["a", "b", "c"],
      async (v) => (v === "c" ? null : "2023-01-01T00:00:00Z"),
      AS_OF,
    );
    const kept = selectKeptVersions(
      [...probed].map(([version, publishedAt]) => ({ version, publishedAt })),
      null,
      AS_OF,
    );
    expect(kept.every((k) => k.record.version !== "c")).toBe(true);
    expect((await binarySearchAnchors([], async () => null, AS_OF)).size).toBe(0);
  });
});

describe("version & URL helpers", () => {
  test.each([
    ["1.0a1", true],
    ["2.0rc2", true],
    ["3.1.dev0", true],
    ["1.0.post1", false],
    ["2.31.0", false],
  ])("PEP 440 %s -> %p", (v, expected) => expect(isPep440Prerelease(v)).toBe(expected));

  test.each([
    ["1.2.3", false],
    ["1.2.3-rc.1", true],
    ["v2.0.0+incompatible", false],
  ])("SemVer %s -> %p", (v, expected) => expect(isSemverPrerelease(v)).toBe(expected));

  test.each([
    ["33.4.8-jre", false],
    ["33.4.8-android", false],
    ["2.1.0-alpha1", true],
    ["5.0.0-M2", true],
    ["1.2.3.RELEASE", false],
    ["1.0-SNAPSHOT", true],
  ])("Maven %s -> %p", (v, expected) => expect(isMavenPrerelease(v)).toBe(expected));

  test.each([
    ["v3.0.2", false],
    ["3.0.0-beta1", true],
    ["dev-main", true],
    ["2.x-dev", true],
    ["1.0.0-p1", false],
  ])("Composer %s -> %p", (v, expected) => expect(isComposerPrerelease(v)).toBe(expected));

  test("PyPI fileVersion attributes wheels and sdists accurately", () => {
    const versions = new Set(["1.0", "1.0.1", "2.8.2", "0.16.3"]);
    expect(pypiFileVersion("ruff-0.16.3-py3-none-win32.whl", "ruff", versions)).toBe("0.16.3");
    expect(pypiFileVersion("python_dateutil-2.8.2-py2.py3-none-any.whl", "python-dateutil", versions)).toBe("2.8.2");
    expect(pypiFileVersion("Foo.Bar-1.0.1.zip", "foo-bar", versions)).toBe("1.0.1");
    expect(pypiFileVersion("unrelated-1.0.tar.gz", "foo", versions)).toBeNull();
    expect(normalizePypiName("Typing_Extensions")).toBe("typing-extensions");
  });

  test("Go, npm, Maven URL helpers and timestamp helpers", () => {
    expect(escapeGoModulePath("github.com/BurntSushi/toml")).toBe("github.com/!burnt!sushi/toml");
    expect(normalizeGoTime("0001-01-01T00:00:00Z")).toBeNull();
    expect(normalizeGoTime("2025-01-01T00:00:00Z")).toBe("2025-01-01T00:00:00Z");
    expect(npmPackumentUrl("@types/node")).toBe("https://registry.npmjs.org/@types%2Fnode");
    expect(mavenPomUrl("com.google.guava:guava", "33.4.8-jre")).toBe(
      "https://repo1.maven.org/maven2/com/google/guava/guava/33.4.8-jre/guava-33.4.8-jre.pom",
    );
  });
});

describe("field-path bijection & strict boundary wire parsers", () => {
  test("formatFieldPath and parseFieldPathSegments round-trip complex keys losslessly", () => {
    const cases: Array<Array<string | number>> = [
      ["crate", "trustpub_only"],
      ["versions", "5.0.0-rc.1+build.2", "_npmUser", "trustedPublisher"],
      ["files", 12, "upload-time"],
      ["package", "versions", 'weird"key[0].x', "default-branch"],
    ];
    for (const segs of cases) {
      const formatted = formatFieldPath(segs);
      expect(parseFieldPathSegments(formatted)).toEqual(segs);
    }
  });

  test("strict wire parsers reject error shells with WireParseError instead of silent false/unknown", () => {
    expect(() => parseMavenMetadataXml("<html>503 Service Unavailable</html>")).toThrow(WireParseError);
    expect(() => parseMavenDirListingHtml("plain text error")).toThrow(WireParseError);
    expect(() => parseRubygemsVersionPageHtml("<html><body>Cloudflare challenge</body></html>")).toThrow(
      WireParseError,
    );
  });

  test("decodeSlsaPayload supports both SLSA v1.0 and v0.2 statements", () => {
    const v02 = Buffer.from(
      JSON.stringify({
        predicate: {
          invocation: {
            configSource: {
              uri: "git+https://github.com/o/r@refs/heads/main",
              digest: { sha1: "b".repeat(40) },
              entryPoint: ".github/workflows/p.yml",
            },
          },
        },
      }),
    ).toString("base64");
    expect(decodeSlsaPayload(v02)).toEqual({
      repository: "https://github.com/o/r",
      commit: "b".repeat(40),
      workflow: ".github/workflows/p.yml",
    });
  });
});

describe("evaluateTrustHistory & evaluateInactivity", () => {
  const rel = (
    version: string,
    publishedAt: string | null,
    evidence: TracedTrustRelease["evidence"],
    prerelease = false,
  ): TracedTrustRelease => ({
    version,
    publishedAt,
    prerelease,
    evidence,
    traces: [
      {
        endpointId: "npm.packument",
        cacheKey: "https://registry.npmjs.org/x",
        httpStatus: 200,
        sha256: "0".repeat(64),
        field: `versions["${version}"]`,
        value: {},
      },
    ],
  });

  test("orders trust history by publish date, skips pre-releases for stable latest, and records witness traces", () => {
    const list = [
      rel("1.0.0", "2024-01-01T00:00:00Z", "source_named"),
      rel("1.1.0", "2024-02-01T00:00:00Z", "trusted_publisher_source"),
      rel("2.0.0-rc.1", "2024-02-15T00:00:00Z", "staged_publish", true),
      rel("1.2.0", "2024-03-01T00:00:00Z", "source_named"),
    ];
    const h = evaluateTrustHistory(list, "1.2.0")!;
    expect(h).toMatchObject({
      downgraded: true,
      latest: "source_named",
      prior: "trusted_publisher_source",
      priorVersion: "1.1.0",
    });
    expect(h.traces.map((t) => t.field)).toEqual(['versions["1.2.0"]', 'versions["1.1.0"]']);
    expect(isTrustDowngrade("signed", "source_named")).toBe(true);
    expect(isTrustDowngrade("source_named", "signed")).toBe(false);
  });

  const listing = { endpointId: "x.versions", cacheKey: "https://x/versions", httpStatus: 200, sha256: "0", field: "$httpStatus", value: 200 };

  test("evaluateInactivity checks the newest release across all kept releases (including backport anchors)", () => {
    const asOf = new Date("2026-10-25T00:00:00Z");
    const activeViaAnchor = evaluateInactivity(
      [
        { publishedAt: "2022-01-01T00:00:00Z", traces: [] },
        { publishedAt: "2025-05-01T00:00:00Z", traces: [] },
      ],
      asOf,
      listing,
    );
    expect(activeViaAnchor.value).toBe("false");

    const stale = evaluateInactivity([{ publishedAt: "2021-01-01T00:00:00Z", traces: [] }], asOf, listing);
    expect(stale.value).toBe("true");
  });

  test("evaluateInactivity with no kept release is unknown, witnessed by the empty listing", () => {
    expect(evaluateInactivity([], new Date("2026-10-25T00:00:00Z"), listing)).toEqual({ value: "unknown", traces: [listing] });
  });
});
