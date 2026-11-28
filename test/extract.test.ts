import { describe, expect, test } from "bun:test";
import { claimLevel, type StoredClaim } from "../src/stages/derived.ts";
import type { SignalValue } from "../src/types.ts";
import { cleanRepoUrl, earliest, selectKeptVersions } from "../src/extract/signals.ts";
import { isDowngrade, trustHistory, type TrustRelease } from "../src/extract/trust.ts";
import { probeAnchorDates } from "../src/extract/probe.ts";
import {
  isComposerPrerelease,
  isMavenPrerelease,
  isPep440Prerelease,
  isSemverPrerelease,
} from "../src/extract/versions.ts";
import { fileVersion } from "../src/adapters/pypi.ts";
import { escapeModulePath } from "../src/adapters/go.ts";
import { parseMetadata, pomUrl } from "../src/adapters/maven.ts";
import { packumentUrl } from "../src/adapters/npm.ts";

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
    expect(kept.map((k) => [k.record.version, k.quarterAnchor, k.isLatest])).toEqual([
      ["1.1", "2024Q1,2024Q2", false],
      ["1.3", "2024Q3", true],
    ]);
  });

  test("keeps the registry's latest even when it anchors nothing", () => {
    const kept = selectKeptVersions(records, "2.0rc1", AS_OF);
    expect(kept.find((k) => k.isLatest)?.record.version).toBe("2.0rc1");
  });

  test("falls back to the newest stable release when the registry names none", () => {
    expect(selectKeptVersions(records, null, AS_OF).find((k) => k.isLatest)?.record.version).toBe("1.3");
  });

  test("falls back to the newest stable release when the named latest is absent from records", () => {
    expect(selectKeptVersions(records, "1.4", AS_OF).find((k) => k.isLatest)?.record.version).toBe("1.3");
  });

  test("falls back to the newest dated non-yanked pre-release when only pre-releases exist", () => {
    const preOnly = [
      { version: "1.0.0-alpha.1", publishedAt: "2024-04-01T00:00:00Z", prerelease: true },
      { version: "1.0.0-beta.1", publishedAt: "2024-06-01T00:00:00Z", prerelease: true },
      { version: "1.0.0-beta.2", publishedAt: "2024-07-01T00:00:00Z", prerelease: true, yanked: true },
    ];
    const kept = selectKeptVersions(preOnly, null, AS_OF);
    expect(kept.map((k) => [k.record.version, k.isLatest, k.quarterAnchor])).toEqual([["1.0.0-beta.1", true, null]]);
  });

  test("a package first released after the backfill start anchors only later quarters", () => {
    const kept = selectKeptVersions([{ version: "0.1", publishedAt: "2024-06-01T00:00:00Z" }], "0.1", AS_OF);
    expect(kept[0]!.quarterAnchor).toBe("2024Q2,2024Q3");
  });
});

describe("probeAnchorDates", () => {
  const dates: Record<string, string> = {};
  const ordered = Array.from({ length: 200 }, (_, i) => {
    const v = `1.0.${i}`;
    dates[v] = new Date(Date.UTC(2022, 0, 1) + i * 5 * 86_400_000).toISOString();
    return v;
  });

  test("finds every quarter anchor with far fewer probes than releases", async () => {
    let calls = 0;
    const probed = await probeAnchorDates(ordered, async (v) => (calls++, dates[v]!), AS_OF);
    expect(calls).toBeLessThan(60);
    expect(calls).toBe(probed.size);

    const records = [...probed].map(([version, publishedAt]) => ({ version, publishedAt }));
    const viaProbe = selectKeptVersions(records, ordered.at(-1)!, AS_OF);
    const exhaustive = selectKeptVersions(
      ordered.map((v) => ({ version: v, publishedAt: dates[v]! })),
      ordered.at(-1)!,
      AS_OF,
    );
    expect(viaProbe.map((k) => [k.record.version, k.quarterAnchor])).toEqual(
      exhaustive.map((k) => [k.record.version, k.quarterAnchor]),
    );
  });

  test("an undated release is never chosen as an anchor", async () => {
    const probed = await probeAnchorDates(["a", "b", "c"], async (v) => (v === "c" ? null : "2023-01-01T00:00:00Z"), AS_OF);
    const kept = selectKeptVersions([...probed].map(([version, publishedAt]) => ({ version, publishedAt })), null, AS_OF);
    expect(kept.every((k) => k.record.version !== "c")).toBe(true);
  });

  test("empty history probes nothing", async () => {
    expect((await probeAnchorDates([], async () => null, AS_OF)).size).toBe(0);
  });
});

describe("version conventions", () => {
  test.each([
    ["1.0a1", true], ["2.0rc2", true], ["3.1.dev0", true], ["1.0b2.dev3", true], ["1.0.post1", false], ["2.31.0", false], ["2024.8.30", false], ["1.0c1", true],
  ])("PEP 440 %s pre-release=%p", (v, expected) => expect(isPep440Prerelease(v)).toBe(expected));

  test.each([
    ["1.2.3", false], ["1.2.3-rc.1", true], ["v2.0.0+incompatible", false], ["v0.0.0-20240101-abcdef", true],
  ])("SemVer %s pre-release=%p", (v, expected) => expect(isSemverPrerelease(v)).toBe(expected));

  test.each([
    ["33.4.8-jre", false], ["33.4.8-android", false], ["2.1.0-alpha1", true], ["5.0.0-M2", true],
    ["1.2.3.RELEASE", false], ["4.13.2", false], ["6.0.0.Beta3", true], ["1.0-SNAPSHOT", true],
  ])("Maven %s pre-release=%p", (v, expected) => expect(isMavenPrerelease(v)).toBe(expected));

  test.each([
    ["v3.0.2", false], ["3.0.0-beta1", true], ["2.0.0-RC2", true], ["dev-main", true], ["2.x-dev", true], ["1.0.0-p1", false],
  ])("Composer %s pre-release=%p", (v, expected) => expect(isComposerPrerelease(v)).toBe(expected));

});

describe("PyPI fileVersion", () => {
  const versions = new Set(["1.0", "1.0.1", "2.8.2", "0.16.3"]);
  test.each([
    ["ruff-0.16.3-py3-none-win32.whl", "ruff", "0.16.3"],
    ["ruff-0.16.3.tar.gz", "ruff", "0.16.3"],
    ["python-dateutil-2.8.2.tar.gz", "python-dateutil", "2.8.2"],
    ["python_dateutil-2.8.2-py2.py3-none-any.whl", "python-dateutil", "2.8.2"],
    ["Foo.Bar-1.0.1.zip", "foo-bar", "1.0.1"],
    ["foo-1.0.win32.exe", "foo", "1.0"],
    ["unrelated-1.0.tar.gz", "foo", null],
  ])("%s -> %s", (file, project, expected) => {
    expect(fileVersion(file, project, versions)).toBe(expected);
  });
});

describe("URL helpers", () => {
  test("Go module paths escape uppercase letters", () => {
    expect(escapeModulePath("github.com/BurntSushi/toml")).toBe("github.com/!burnt!sushi/toml");
  });

  test("npm scoped names encode the slash", () => {
    expect(packumentUrl("@types/node")).toBe("https://registry.npmjs.org/@types%2Fnode");
    expect(packumentUrl("react")).toBe("https://registry.npmjs.org/react");
  });

  test("Maven coordinates map onto the repository layout", () => {
    expect(pomUrl("com.google.guava:guava", "33.4.8-jre")).toBe(
      "https://repo1.maven.org/maven2/com/google/guava/guava/33.4.8-jre/guava-33.4.8-jre.pom",
    );
  });

  test("maven-metadata.xml parsing keeps deploy order", () => {
    const xml = "<metadata><versioning><release>2.0</release><versions><version>1.0</version><version>2.0</version></versions></versioning></metadata>";
    expect(parseMetadata(xml)).toEqual({ versions: ["1.0", "2.0"], release: "2.0" });
  });

  test.each([
    ["git+https://github.com/sigstore/sigstore-js.git", "https://github.com/sigstore/sigstore-js"],
    ["git://github.com/a/b.git", "https://github.com/a/b"],
    ["git@github.com:a/b.git", "https://github.com/a/b"],
    ["github:a/b", "https://github.com/a/b"],
    ["https://github.com/a/b#readme", "https://github.com/a/b"],
    ["not a url", null],
    ["", null],
  ])("cleanRepoUrl(%s)", (input, expected) => expect(cleanRepoUrl(input)).toBe(expected));
});

describe("trust downgrade (pnpm no-downgrade)", () => {
  const r = (version: string, publishedAt: string | null, evidence: TrustRelease["evidence"], prerelease = false): TrustRelease => ({ version, publishedAt, evidence, prerelease });

  test("history is ordered by publish date, not version", () => {
    // 1.9.9 is a backport published after 2.0.0; 2.0.0 had provenance and is the latest by tag.
    const releases = [r("1.0.0", "2024-01-01T00:00:00Z", "none"), r("2.0.0", "2024-06-01T00:00:00Z", "none"), r("1.9.9", "2024-07-01T00:00:00Z", "source_named")];
    expect(trustHistory(releases, "2.0.0")).toEqual({ latest: "none", prior: "none", priorVersion: null });
    expect(trustHistory(releases, "1.9.9")).toEqual({ latest: "source_named", prior: "none", priorVersion: null });
  });

  test("a weaker latest release is a downgrade; equal or stronger is not", () => {
    const releases = [r("1.0.0", "2024-01-01T00:00:00Z", "source_named"), r("1.1.0", "2024-02-01T00:00:00Z", "trusted_publisher_source"), r("1.2.0", "2024-03-01T00:00:00Z", "source_named")];
    const t = trustHistory(releases, "1.2.0")!;
    expect(t).toEqual({ latest: "source_named", prior: "trusted_publisher_source", priorVersion: "1.1.0" });
    expect(isDowngrade(t)).toBe(true);
    expect(isDowngrade(trustHistory(releases, "1.1.0")!)).toBe(false);
  });

  test("a stable release ignores pre-releases in its history; a pre-release does not", () => {
    const releases = [r("2.0.0-rc.1", "2024-01-01T00:00:00Z", "trusted_publisher_source", true), r("2.0.0", "2024-02-01T00:00:00Z", "none"), r("2.1.0-rc.1", "2024-03-01T00:00:00Z", "none", true)];
    expect(isDowngrade(trustHistory(releases, "2.0.0")!)).toBe(false);
    expect(isDowngrade(trustHistory(releases, "2.1.0-rc.1")!)).toBe(true);
  });

  test("releases after the snapshot instant leave the history, but a latest published after it still counts", () => {
    const asOf = new Date("2024-06-01T00:00:00Z");
    const releases = [r("1.0.0", "2024-01-01T00:00:00Z", "trusted_publisher_source"), r("1.1.0", "2024-06-02T00:00:00Z", "staged_publish"), r("1.2.0", "2024-06-03T00:00:00Z", "none")];
    expect(trustHistory(releases, "1.2.0", asOf)).toEqual({ latest: "none", prior: "trusted_publisher_source", priorVersion: "1.0.0" });
    expect(trustHistory(releases, "1.2.0")!.prior).toBe("staged_publish");
  });

  test("an unknown or undated latest release has no trust history", () => {
    expect(trustHistory([r("1.0.0", null, "none")], "1.0.0")).toBeNull();
    expect(trustHistory([r("1.0.0", "2024-01-01T00:00:00Z", "none")], "9.9.9")).toBeNull();
  });
});

describe("signed claim ladder", () => {
  const v = (value: SignalValue, evidence: string | null = null) => ({ value, evidence });
  const none: StoredClaim = { read: null, repository: null, commit: null, workflow: null };
  const named: StoredClaim = { read: true, repository: "https://github.com/o/r", commit: "a".repeat(40), workflow: ".github/workflows/r.yml" };

  test("a claim naming repository and commit is source named; one naming no source is signed", () => {
    expect(claimLevel("pypi", { artifact_signature: v("true") }, named)).toBe("source_named");
    // PyPI's Google Cloud publishers: a certificate without repository or commit.
    expect(claimLevel("pypi", { artifact_signature: v("true") }, { read: true, repository: null, commit: null, workflow: null })).toBe("signed");
    // A repository without a commit is not source named either.
    expect(claimLevel("npm", { transparency_log: v("true") }, { ...named, commit: null })).toBe("signed");
    // An unreadable claim still proves a signature.
    expect(claimLevel("npm", { transparency_log: v("true") }, { ...none, read: false })).toBe("signed");
    expect(claimLevel("pypi", { artifact_signature: v("false") }, none)).toBe("none");
  });

  test("Maven: PGP is signed, each bundle placed by its own certificate", () => {
    const pgp = { artifact_signature: v("true", "https://x/a-1.pom.asc"), transparency_log: v("false"), build_provenance: v("false") };
    expect(claimLevel("maven", pgp, none)).toBe("signed");
    expect(claimLevel("maven", { ...pgp, transparency_log: v("true") }, named)).toBe("source_named");
    expect(claimLevel("maven", { ...pgp, transparency_log: v("true") }, { ...named, repository: null, commit: null })).toBe("signed");
    expect(claimLevel("maven", { artifact_signature: v("false"), transparency_log: v("false"), build_provenance: v("false") }, none)).toBe("none");
  });

  test("RubyGems without an attestation is unknown, and registries without signing have no ladder", () => {
    expect(claimLevel("rubygems", { transparency_log: v("false") }, none)).toBe("unknown");
    for (const e of ["crates", "go", "packagist"] as const) expect(claimLevel(e, {}, none)).toBeNull();
  });
});

describe("paper ladder", () => {
  test("levels rank none < signed < source named < trusted publisher (+ source) < staged publish", () => {
    expect(isDowngrade({ latest: "signed", prior: "source_named" })).toBe(true);
    expect(isDowngrade({ latest: "source_named", prior: "signed" })).toBe(false);
    expect(isDowngrade({ latest: "trusted_publisher_source", prior: "staged_publish" })).toBe(true);
    // crates.io: losing the unsigned trusted-publisher record is a downgrade too.
    expect(isDowngrade({ latest: "none", prior: "trusted_publisher" })).toBe(true);
  });
});

describe("signal helpers", () => {
  test("earliest normalises and ignores unparseable timestamps", () => {
    expect(earliest(["2024-02-01T00:00:00Z", "garbage", null, "2024-01-01T00:00:00.5Z"])).toBe("2024-01-01T00:00:00.500Z");
    expect(earliest([])).toBeNull();
  });
});

describe("human-readable dates", () => {
  test("format instants and months in UTC", async () => {
    const { humanDate, humanMonth } = await import("../src/report/labels.ts");
    expect(humanDate("2026-10-13T09:14:26.098Z")).toBe("13 Oct 2026, 09:14 UTC");
    expect(humanDate("2026-10-13", true)).toBe("13 Oct 2026");
    expect(humanDate("not a date")).toBe("not a date");
    expect(humanMonth("2026-07")).toBe("Jul 2026");
    // Some ICU versions abbreviate September as "Sept" in en-GB.
    expect(humanDate("2026-09-03T00:00:00Z", true)).toBe("3 Sep 2026");
  });
});

