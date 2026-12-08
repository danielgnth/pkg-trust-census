/**
 * Golden signal extraction & FieldTrace provenance tests across all 7 registry plug-ins,
 * driven by `FixturePort` against the real M0 captured responses in `test/fixtures/`.
 */

import { describe, expect, test } from "bun:test";
import { cratesPlugin } from "../src/adapters/crates/index.ts";
import { goPlugin } from "../src/adapters/go/index.ts";
import { getPlugin } from "../src/adapters/index.ts";
import {
  compareMavenVersions,
  deployOrder,
  latestMavenCandidate,
  mavenPomUrl,
  parseMavenDirListingHtml,
} from "../src/adapters/maven/helpers.ts";
import { mavenPlugin } from "../src/adapters/maven/index.ts";
import {
  isNpmSecurityPlaceholder,
  NPM_NO_RELEASE_LEFT,
  npmPackumentUrl,
  npmTrustEvidence,
} from "../src/adapters/npm/helpers.ts";
import { npmPlugin } from "../src/adapters/npm/index.ts";
import { packagistPlugin } from "../src/adapters/packagist/index.ts";
import { pypiJsonUrl, pypiSimpleUrl } from "../src/adapters/pypi/helpers.ts";
import { pypiPlugin } from "../src/adapters/pypi/index.ts";
import { rubygemsPlugin } from "../src/adapters/rubygems/index.ts";
import type { RegistryPlugin } from "../src/adapters/types.ts";
import { getRegisteredEndpoint } from "../src/core/endpoint.ts";
import { FixturePort } from "../src/http/replay.ts";
import {
  RELEASE_SIGNALS,
  type Candidate,
  type EcosystemId,
  type ExtractedPackage,
  type SignalId,
  type SignalPoint,
} from "../src/types.ts";

const CTX = { asOf: new Date("2026-10-01T00:00:00Z") };
const fixture = (name: string) => Bun.file(`test/fixtures/${name}`).text();

function candidate(ecosystem: EcosystemId, name: string): Candidate {
  const deps = ecosystem === "go" || ecosystem === "maven";
  return {
    ecosystem,
    name,
    layer: "top",
    rank: 1,
    rankFrame: deps ? "dependents" : "downloads",
    downloadCount: deps ? null : 100,
    dependentCount: deps ? 100 : null,
  };
}

async function runPlugin<B>(
  plugin: RegistryPlugin<B>,
  cand: Candidate,
  routes: Record<string, string | { status?: number; body: string }>,
): Promise<ExtractedPackage> {
  const port = new FixturePort(routes);
  const bundle = await plugin.collect(cand, port, CTX);
  return plugin.extract(cand, bundle, CTX);
}

function relSig(pkg: ExtractedPackage, version: string, signal: SignalId): SignalPoint | undefined {
  return pkg.signals.find((s) => s.scope === "release" && s.version === version && s.signal === signal);
}

function pkgSig(pkg: ExtractedPackage, signal: SignalId): SignalPoint | undefined {
  return pkg.signals.find((s) => s.scope === "package" && s.signal === signal);
}

/** Verifies every SignalPoint carries valid Where-, Why-, and How-provenance. */
function assertValidProvenance(pkg: ExtractedPackage): void {
  for (const v of pkg.keptVersions) {
    const relSignals = pkg.signals
      .filter((s) => s.scope === "release" && s.version === v.version)
      .map((s) => s.signal)
      .sort();
    expect(relSignals).toEqual([...RELEASE_SIGNALS].sort());
  }

  for (const s of pkg.signals) {
    const where = `${s.ecosystem}/${s.package}@${s.version ?? "pkg"} ${s.signal}`;
    expect([where, s.ruleId.startsWith(`${s.ecosystem}.`)]).toEqual([where, true]);

    if (s.scope === "release") {
      const meta = getPlugin(s.ecosystem).signalMeta[s.signal as (typeof RELEASE_SIGNALS)[number]];
      expect([where, s.availability]).toEqual([where, meta.availability]);
    }

    if (s.availability === "observable" || s.availability === "inferred") {
      expect([where, s.traces.length > 0]).toEqual([where, true]);
      if (s.availability === "observable") {
        // Observable release signals only become `unknown` when a secondary endpoint 404s or is undated
        expect(["true", "false", "unknown"]).toContain(s.value);
      }
      for (const t of s.traces) {
        expect([where, Boolean(getRegisteredEndpoint(t.endpointId))]).toEqual([where, true]);
        expect([where, t.sha256]).toEqual([where, expect.stringMatching(/^[0-9a-f]{64}$/)]);
        expect([where, t.field.length > 0]).toEqual([where, true]);
      }
    } else if (s.availability === "not_exposed") {
      expect([where, s.value, s.traces]).toEqual([where, "unknown", []]);
    } else {
      expect([where, s.value, s.traces]).toEqual([where, "false", []]);
    }
  }
}

describe("PyPI plug-in", () => {
  async function sigstoreRoutes(provenanceOverride?: string | { status: number; body: string }) {
    const simple = await fixture("pypi-simple-sigstore.json");
    const body = provenanceOverride ?? (await fixture("pypi-provenance-sigstore.json"));
    const routes: Record<string, string | { status?: number; body: string }> = {
      [pypiSimpleUrl("sigstore")]: simple,
      [pypiJsonUrl("sigstore")]: JSON.stringify({ info: { version: "4.5.0" } }),
    };
    for (const f of JSON.parse(simple).files) {
      if (f.provenance) routes[f.provenance] = body;
    }
    return routes;
  }

  test("extracts PEP 740 trusted publishing, signed, and Fulcio source_named with field traces", async () => {
    const pkg = await runPlugin(pypiPlugin, candidate("pypi", "sigstore"), await sigstoreRoutes());
    expect(pkg.latestVersion).toBe("4.5.0");

    const tp = relSig(pkg, "4.5.0", "trusted_publishing")!;
    expect(tp.value).toBe("true");
    expect(tp.traces.some((t) => t.endpointId === "pypi.provenance" && t.field.includes("publisher"))).toBe(true);

    const signed = relSig(pkg, "4.5.0", "signed")!;
    expect(signed).toMatchObject({ value: "true", details: { attestedFiles: 2, totalFiles: 2 } });

    const src = relSig(pkg, "4.5.0", "source_named")!;
    expect(src.value).toBe("true");
    expect(src.details?.repository).toBe("https://github.com/sigstore/sigstore-python");
    expect(src.details?.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(src.traces.some((t) => t.field.endsWith("#fulcio.commit"))).toBe(true);

    assertValidProvenance(pkg);
  });

  test("provenance HTTP 404 keeps signed=true and trusted_publishing=true (from PEP 740 index) while marking claimRead=false", async () => {
    const pkg = await runPlugin(
      pypiPlugin,
      candidate("pypi", "sigstore"),
      await sigstoreRoutes({ status: 404, body: "" }),
    );
    expect(relSig(pkg, "4.5.0", "signed")!.value).toBe("true");
    expect(relSig(pkg, "4.5.0", "trusted_publishing")!.value).toBe("true");
    expect(relSig(pkg, "4.5.0", "source_named")!).toMatchObject({
      value: "false",
      details: { claimLevel: "signed", hasSignedBundle: true, claimRead: false },
    });
    assertValidProvenance(pkg);
  });

  test("unattested PyPI release is false for signed/source_named and unknown for inferred trusted_publishing", async () => {
    const pkg = await runPlugin(pypiPlugin, candidate("pypi", "ruff"), {
      [pypiSimpleUrl("ruff")]: await fixture("pypi-simple-ruff.json"),
      [pypiJsonUrl("ruff")]: JSON.stringify({ info: { version: "0.16.3" } }),
    });
    expect(relSig(pkg, "0.16.3", "signed")!.value).toBe("false");
    expect(relSig(pkg, "0.16.3", "source_named")!.value).toBe("false");
    expect(relSig(pkg, "0.16.3", "trusted_publishing")!.value).toBe("unknown");
    assertValidProvenance(pkg);
  });

  test("rankTop sorts by downloads and normalizes PEP 503 project names", async () => {
    const port = new FixturePort({
      "https://raw.githubusercontent.com/hugovk/top-pypi-packages/main/top-pypi-packages.json":
        JSON.stringify({
          rows: [
            { project: "Typing_Extensions", download_count: 50 },
            { project: "boto3", download_count: 900 },
            { project: "requests", download_count: 300 },
          ],
        }),
    });
    const ranked = await pypiPlugin.rankTop(2, port);
    expect(ranked.map((c) => [c.rank, c.name, c.downloadCount])).toEqual([
      [1, "boto3", 900],
      [2, "requests", 300],
    ]);
  });
});

describe("npm plug-in", () => {
  test("rankTop re-ranks by npm downloads: unscoped names in bulk, scoped names one by one", async () => {
    const eco = "https://packages.ecosyste.ms/api/v1/registries/npmjs.org/packages?sort=downloads&order=desc&per_page=100&page=1";
    const port = new FixturePort({
      [eco]: JSON.stringify([
        { name: "chalk", downloads: 10, dependent_packages_count: 1 },
        { name: "@types/node", downloads: 5, dependent_packages_count: 1 },
        { name: "lodash", downloads: 1, dependent_packages_count: 1 },
      ]),
      "https://api.npmjs.org/downloads/point/last-month/chalk,lodash": JSON.stringify({
        chalk: { downloads: 100 },
        lodash: { downloads: 300 },
      }),
      "https://api.npmjs.org/downloads/point/last-month/@types/node": JSON.stringify({ downloads: 200 }),
    });
    const ranked = await npmPlugin.rankTop(3, port);
    expect(ranked.map((c) => [c.rank, c.name, c.downloadCount])).toEqual([
      [1, "lodash", 300],
      [2, "@types/node", 200],
      [3, "chalk", 100],
    ]);
  });

  function npmAttestationsPayload(repo: string, commit: string, workflow: string): string {
    const statement = {
      predicateType: "https://slsa.dev/provenance/v1",
      predicate: {
        buildDefinition: {
          externalParameters: { workflow: { ref: "refs/tags/v1", repository: repo, path: workflow } },
          resolvedDependencies: [{ uri: `git+${repo}@refs/tags/v1`, digest: { gitCommit: commit } }],
        },
      },
    };
    return JSON.stringify({
      attestations: [
        { predicateType: "https://github.com/npm/attestation/tree/main/specs/publish/v0.1", bundle: {} },
        {
          predicateType: "https://slsa.dev/provenance/v1",
          bundle: { dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString("base64") } },
        },
      ],
    });
  }

  async function npmRoutes(name: string) {
    const body = await fixture(`npm-packument-${name}.json`);
    const routes: Record<string, string> = { [npmPackumentUrl(name)]: body };
    for (const m of Object.values(JSON.parse(body).versions ?? {}) as any[]) {
      const url = m.dist?.attestations?.url;
      if (url) routes[url] = npmAttestationsPayload(`https://github.com/x/${name}`, "a".repeat(40), ".github/workflows/release.yml");
    }
    return routes;
  }

  test("extracts trusted_publishing, signed, SLSA source_named, and registry_integrity", async () => {
    const pkg = await runPlugin(npmPlugin, candidate("npm", "sigstore"), await npmRoutes("sigstore"));
    expect(pkg.latestVersion).toBe("5.0.0");
    expect(relSig(pkg, "5.0.0", "trusted_publishing")!.value).toBe("true");
    expect(relSig(pkg, "5.0.0", "signed")!.value).toBe("true");

    const src = relSig(pkg, "5.0.0", "source_named")!;
    expect(src.value).toBe("true");
    expect(src.details).toMatchObject({
      claimLevel: "source_named",
      repository: "https://github.com/x/sigstore",
      commit: "a".repeat(40),
      workflow: ".github/workflows/release.yml@refs/tags/v1",
    });
    expect(src.traces.some((t) => t.field.endsWith("#slsa.commit"))).toBe(true);
    assertValidProvenance(pkg);
  });

  test("chalk has registry_integrity (dist.signatures) without publisher signature or trusted publishing", async () => {
    const pkg = await runPlugin(npmPlugin, candidate("npm", "chalk"), await npmRoutes("chalk"));
    expect(relSig(pkg, "6.0.0", "registry_integrity")!.value).toBe("true");
    expect(relSig(pkg, "6.0.0", "signed")!.value).toBe("false");
    expect(relSig(pkg, "6.0.0", "source_named")!.value).toBe("false");
    expect(relSig(pkg, "6.0.0", "trusted_publishing")!.value).toBe("false");
    assertValidProvenance(pkg);
  });

  test("0.0.1-security holding packages mark notPackage and emit zero release signals", async () => {
    expect(["0.0.1-security", "0.0.1-security.0"].every(isNpmSecurityPlaceholder)).toBe(true);
    expect(isNpmSecurityPlaceholder("5.0.0-security.0")).toBe(false);

    const takenDown = {
      "dist-tags": { latest: "0.0.1-security.0" },
      time: { "0.0.1-security.0": "2025-11-12T11:45:00Z" },
      versions: { "0.0.1-security.0": {} },
    };
    const pkg = await runPlugin(npmPlugin, candidate("npm", "gone"), {
      [npmPackumentUrl("gone")]: JSON.stringify(takenDown),
    });
    expect(pkg.notPackage).toBe(NPM_NO_RELEASE_LEFT);
    expect(pkg.keptVersions).toEqual([]);
    expect(pkg.signals).toEqual([]);
  });

  test("detects trust_downgrade when latest release drops earlier trustedPublisher + provenance", async () => {
    const att = {
      attestations: {
        url: "https://registry.npmjs.org/-/npm/v1/attestations/d@2.0.0",
        provenance: { predicateType: "https://slsa.dev/provenance/v1" },
      },
    };
    expect(npmTrustEvidence({ _npmUser: { approver: { name: "x" } } })).toBe("staged_publish");
    expect(npmTrustEvidence({ _npmUser: { trustedPublisher: { id: "github" } }, dist: att })).toBe(
      "trusted_publisher_source",
    );
    expect(npmTrustEvidence({ _npmUser: { trustedPublisher: { id: "github" } } })).toBe("none");

    const doc = {
      "dist-tags": { latest: "2.0.1" },
      time: {
        "1.0.0": "2025-01-01T00:00:00Z",
        "2.0.0": "2025-06-01T00:00:00Z",
        "2.0.1": "2025-09-08T13:00:00Z",
      },
      versions: {
        "1.0.0": {},
        "2.0.0": { _npmUser: { trustedPublisher: { id: "github" } }, dist: att },
        "2.0.1": {},
      },
    };
    const pkg = await runPlugin(npmPlugin, candidate("npm", "d"), {
      [npmPackumentUrl("d")]: JSON.stringify(doc),
      "https://registry.npmjs.org/-/npm/v1/attestations/d@2.0.0": npmAttestationsPayload(
        "https://github.com/o/d",
        "c".repeat(40),
        ".github/workflows/ci.yml",
      ),
    });
    const dg = pkgSig(pkg, "trust_downgrade")!;
    expect(dg.value).toBe("true");
    expect(dg.details).toMatchObject({
      latestLevel: "none",
      priorLevel: "trusted_publisher_source",
      priorVersion: "2.0.0",
    });
    assertValidProvenance(pkg);
  });
});

describe("crates.io plug-in", () => {
  async function cratesRoutes(name: string, file: string, defaultVersion: string, extraCrate: Record<string, unknown> = {}) {
    const page = JSON.parse(await fixture(file));
    page.meta.next_page = null;
    return {
      [`https://crates.io/api/v1/crates/${name}/versions?per_page=100&sort=date`]: JSON.stringify(page),
      [`https://crates.io/api/v1/crates/${name}?include=default_version`]: JSON.stringify({
        crate: { default_version: defaultVersion, repository: "https://github.com/x/y", ...extraCrate },
      }),
    };
  }

  test("trustpub_data yields trusted_publishing=true and trustpub_only yields token_lockout", async () => {
    const on = await runPlugin(
      cratesPlugin,
      candidate("crates", "bon"),
      await cratesRoutes("bon", "crates-versions-bon.json", "3.9.3", { trustpub_only: true }),
    );
    expect(relSig(on, "3.9.3", "trusted_publishing")!.value).toBe("true");
    expect(relSig(on, "3.9.3", "signed")!.value).toBe("false");
    expect(pkgSig(on, "token_lockout")!.value).toBe("true");
    assertValidProvenance(on);

    const missing = await runPlugin(
      cratesPlugin,
      candidate("crates", "bon"),
      await cratesRoutes("bon", "crates-versions-bon.json", "3.9.3"),
    );
    expect(pkgSig(missing, "token_lockout")!.value).toBe("unknown");

    const serde = await runPlugin(
      cratesPlugin,
      candidate("crates", "serde"),
      await cratesRoutes("serde", "crates-versions-serde.json", "1.0.229"),
    );
    expect(relSig(serde, "1.0.229", "trusted_publishing")!.value).toBe("false");
    assertValidProvenance(serde);
  });
});

describe("RubyGems plug-in", () => {
  test("extracts rubygems_mfa_required, HTML Pushed by, and Sigstore Fulcio source_named", async () => {
    const versions = JSON.parse(await fixture("rubygems-versions-rails.json")) as Array<{ number: string }>;
    const bundle = await fixture("rubygems-attestations-rails.json");
    const tpPage = await fixture("rubygems-page-rails-8.1.3.1.html");
    const userPage = await fixture("rubygems-page-rails-7.0.0.html");
    const oldPage = await fixture("rubygems-page-rails-4.0.0.html");
    const oldest = versions.at(-1)!.number;

    const routes: Record<string, string> = {
      "https://rubygems.org/api/v1/versions/rails.json": JSON.stringify(versions),
      "https://rubygems.org/api/v1/gems/rails.json": JSON.stringify({ version: "8.1.3.1" }),
    };
    for (const v of versions) {
      routes[`https://rubygems.org/api/v1/attestations/rails-${v.number}.json`] = v.number === "8.1.3.1" ? bundle : "[]";
      routes[`https://rubygems.org/gems/rails/versions/${v.number}`] =
        v.number === "8.1.3.1" ? tpPage : v.number === oldest ? oldPage : userPage;
    }

    const pkg = await runPlugin(rubygemsPlugin, candidate("rubygems", "rails"), routes);
    expect(pkg.latestVersion).toBe("8.1.3.1");
    expect(relSig(pkg, "8.1.3.1", "rubygems_mfa_required")!.value).toBe("true");
    expect(relSig(pkg, "8.1.3.1", "trusted_publishing")!.value).toBe("true");
    expect(relSig(pkg, "8.1.3.1", "signed")!.value).toBe("true");

    const src = relSig(pkg, "8.1.3.1", "source_named")!;
    expect(src.value).toBe("true");
    expect(src.details?.repository).toBe("https://github.com/rails/rails");
    expect(src.details?.commit).toMatch(/^[0-9a-f]{40}$/);

    // Older user-pushed unattested release: signed is `unknown` (classic X.509 gem certs aren't indexed),
    // while `trusted_publishing` is `false` because the HTML page links `/profiles/*`.
    const olderUser = pkg.keptVersions.find((v) => !v.isLatest && v.version !== oldest)!;
    expect(relSig(pkg, olderUser.version, "signed")!.value).toBe("unknown");
    expect(relSig(pkg, olderUser.version, "trusted_publishing")!.value).toBe("false");
    assertValidProvenance(pkg);
  });
});

describe("Go plug-in", () => {
  test("verifies sum.golang.org inclusion and falls back to @v/list when @latest is 404", async () => {
    const latest = await fixture("go-latest-gorilla-mux.json");
    const pkg = await runPlugin(goPlugin, candidate("go", "github.com/gorilla/mux"), {
      "https://proxy.golang.org/github.com/gorilla/mux/@v/list": "v1.8.0\nv1.8.1\nv1.9.0-rc.1\n",
      "https://proxy.golang.org/github.com/gorilla/mux/@latest": latest,
      "https://proxy.golang.org/github.com/gorilla/mux/@v/v1.8.0.info": JSON.stringify({
        Version: "v1.8.0",
        Time: "2020-08-17T07:28:15Z",
      }),
      "https://proxy.golang.org/github.com/gorilla/mux/@v/v1.8.1.info": latest,
      "https://sum.golang.org/lookup/github.com/gorilla/mux@v1.8.1": await fixture("go-sumdb-gorilla-mux.txt"),
    });
    expect(pkg.latestVersion).toBe("v1.8.1");
    expect(relSig(pkg, "v1.8.1", "registry_integrity")!.value).toBe("true");
    expect(relSig(pkg, "v1.8.1", "trusted_publishing")!.availability).toBe("not_applicable");
    assertValidProvenance(pkg);

    const fallback = await runPlugin(goPlugin, candidate("go", "github.com/example/gone-repo"), {
      "https://proxy.golang.org/github.com/example/gone-repo/@v/list": "v0.1.0\nv0.7.0\nv1.0.0-rc1\n",
      "https://proxy.golang.org/github.com/example/gone-repo/@latest": { status: 404, body: "" },
      "https://proxy.golang.org/github.com/example/gone-repo/@v/v0.7.0.info": { status: 404, body: "" },
      "https://proxy.golang.org/github.com/example/gone-repo/@v/v0.1.0.info": { status: 404, body: "" },
      "https://sum.golang.org/lookup/github.com/example/gone-repo@v0.7.0":
        "48630086\ngithub.com/example/gone-repo v0.7.0 h1:abc=\n",
    });
    expect(fallback.latestVersion).toBe("v0.7.0");
    expect(relSig(fallback, "v0.7.0", "registry_integrity")!.value).toBe("true");
    assertValidProvenance(fallback);
  });

  test("a pseudo-version @latest is kept as latest but never anchors a quarter", async () => {
    const pseudo = "v0.0.0-20240105120000-abcdefabcdef";
    const pkg = await runPlugin(goPlugin, candidate("go", "github.com/example/untagged"), {
      "https://proxy.golang.org/github.com/example/untagged/@v/list": "",
      "https://proxy.golang.org/github.com/example/untagged/@latest": JSON.stringify({ Version: pseudo, Time: "2024-01-05T12:00:00Z" }),
      [`https://sum.golang.org/lookup/github.com/example/untagged@${pseudo}`]: `1\ngithub.com/example/untagged ${pseudo} h1:abc=\n`,
    });
    expect(pkg.keptVersions.map((v) => [v.version, v.isLatest, v.quarterAnchors])).toEqual([[pseudo, true, []]]);
    assertValidProvenance(pkg);
  });
});

describe("Maven Central plug-in", () => {
  const ga = "org.example:lib";
  const base = "https://repo1.maven.org/maven2/org/example/lib";

  test("orders versions by deploy listing, resolves Last-Modified anchors, and probes .jar.asc only when POM is unsigned", async () => {
    expect(["1.0.3", "1.2", "1.10", "1.9.13", "2.0.SP1", "2.0"].sort(compareMavenVersions)).toEqual([
      "1.0.3",
      "1.2",
      "1.9.13",
      "1.10",
      "2.0",
      "2.0.SP1",
    ]);
    const parsedListing = parseMavenDirListingHtml(
      '<pre><a href="1.0/">1.0/</a> - -\n<a href="3.2.2/">3.2.2/</a> 2015-11-12 21:53 -\n<a href="20040616/">20040616/</a> 2005-11-08 22:31 -</pre>',
    );
    expect(deployOrder(["1.0", "3.2.2", "20040616"], parsedListing.entries)).toEqual(["1.0", "20040616", "3.2.2"]);
    expect(
      await latestMavenCandidate(
        ["20040616", "3.2.2"],
        ["3.2.2", "20040616"],
        async (v) => (v === "3.2.2" ? "2015-11-12T00:00:00Z" : "2005-01-01T00:00:00Z"),
      ),
    ).toBe("3.2.2");

    // 1.0 has .pom.asc (so .jar.asc is NOT placed in FixturePort — proving collect() never requests it!)
    // 1.1 has no .pom.asc and no .pom.sigstore.json, so collect() falls back to HEAD .jar.asc (200).
    // 1.2 has .pom.sigstore.json with a Fulcio X.509 certificate naming repository + commit -> source_named=true.
    const [railsBundle] = JSON.parse(await fixture("rubygems-attestations-rails.json")) as any[];
    const sigstoreBody = JSON.stringify({ verificationMaterial: railsBundle.verificationMaterial });

    const routes: Record<string, string | { status?: number; body: string }> = {
      [`${base}/maven-metadata.xml`]:
        "<metadata><versioning><versions><version>1.0</version><version>1.1</version><version>1.2</version></versions></versioning></metadata>",
      [`${base}/`]:
        '<pre><a href="1.0/">1.0/</a> 2024-02-01 10:00 -\n<a href="1.1/">1.1/</a> 2024-08-01 10:00 -\n<a href="1.2/">1.2/</a> 2025-02-01 10:00 -</pre>',
      [`HEAD ${mavenPomUrl(ga, "1.0")}`]: JSON.stringify({ "last-modified": "Thu, 01 Feb 2024 10:00:00 GMT" }),
      [`HEAD ${mavenPomUrl(ga, "1.1")}`]: JSON.stringify({ "last-modified": "Thu, 01 Aug 2024 10:00:00 GMT" }),
      [`HEAD ${mavenPomUrl(ga, "1.2")}`]: JSON.stringify({ "last-modified": "Sat, 01 Feb 2025 10:00:00 GMT" }),
      [`HEAD ${mavenPomUrl(ga, "1.0")}.asc`]: "{}",
      [`${mavenPomUrl(ga, "1.0")}.sigstore.json`]: { status: 404, body: "" },
      [`HEAD ${base}/1.0/lib-1.0.jar.build.slsa`]: { status: 404, body: "{}" },
      [`HEAD ${mavenPomUrl(ga, "1.1")}.asc`]: { status: 404, body: "{}" },
      [`${mavenPomUrl(ga, "1.1")}.sigstore.json`]: { status: 404, body: "" },
      [`HEAD ${base}/1.1/lib-1.1.jar.asc`]: "{}",
      [`HEAD ${base}/1.1/lib-1.1.jar.build.slsa`]: { status: 404, body: "{}" },
      [`HEAD ${mavenPomUrl(ga, "1.2")}.asc`]: "{}",
      [`${mavenPomUrl(ga, "1.2")}.sigstore.json`]: sigstoreBody,
      [`HEAD ${base}/1.2/lib-1.2.jar.build.slsa`]: { status: 404, body: "{}" },
    };

    const pkg = await runPlugin(mavenPlugin, candidate("maven", ga), routes);
    expect(pkg.latestVersion).toBe("1.2");
    expect(relSig(pkg, "1.0", "signed")!.value).toBe("true");
    expect(relSig(pkg, "1.0", "source_named")!.value).toBe("false");
    expect(relSig(pkg, "1.1", "signed")!.value).toBe("true");
    expect(relSig(pkg, "1.1", "source_named")!.value).toBe("false");
    expect(relSig(pkg, "1.2", "signed")!.value).toBe("true");
    expect(relSig(pkg, "1.2", "source_named")!).toMatchObject({
      value: "true",
      details: { claimLevel: "source_named", repository: "https://github.com/rails/rails" },
    });
    assertValidProvenance(pkg);
  });
});

describe("Packagist plug-in", () => {
  test("falls back to default-branch when no tagged releases exist, and ignores dev branches otherwise", async () => {
    const monolog = await runPlugin(packagistPlugin, candidate("packagist", "monolog/monolog"), {
      "https://packagist.org/packages/monolog/monolog.json": await fixture("packagist-monolog.json"),
    });
    expect(monolog.latestVersion).toBe("dev-main");
    expect(monolog.keptVersions).toHaveLength(1);
    assertValidProvenance(monolog);

    const taggedDoc = {
      package: {
        versions: {
          "dev-master": { time: "2026-01-01T00:00:00+00:00", "default-branch": true },
          "1.1.4": { time: "2021-05-03T14:00:00+00:00" },
          "3.0.2": { time: "2024-09-10T10:00:00+00:00" },
        },
      },
    };
    const psr = await runPlugin(packagistPlugin, candidate("packagist", "psr/log"), {
      "https://packagist.org/packages/psr/log.json": JSON.stringify(taggedDoc),
    });
    expect(psr.latestVersion).toBe("3.0.2");
    expect(psr.keptVersions.map((v) => v.version)).toEqual(["1.1.4", "3.0.2"]);
    assertValidProvenance(psr);
  });

  test("a package listing no releases still traces its unknown inactive_36m to that listing", async () => {
    const empty = await runPlugin(packagistPlugin, candidate("packagist", "acme/empty"), {
      "https://packagist.org/packages/acme/empty.json": JSON.stringify({ package: { name: "acme/empty", versions: {} } }),
    });
    expect(empty.keptVersions).toEqual([]);
    const inactive = empty.signals.find((s) => s.signal === "inactive_36m")!;
    expect([inactive.value, inactive.traces.map((t) => t.field)]).toEqual(["unknown", ["package.versions"]]);
    assertValidProvenance(empty);
  });
});
