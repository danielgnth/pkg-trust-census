/**
 * Extract tests for every adapter, run against the captured M0 fixtures where they exist
 * and small synthetic responses where a fixture cannot express the case (Maven dates).
 *
 * Each test also checks the extracted signals against src/facts — an adapter that emits
 * `unknown` for a signal the facts call "observable", or a percentage for a "no
 * mechanism" cell, would make the matrix lie.
 */

import { describe, expect, test } from "bun:test";
import type { Candidate, EcosystemId, ExtractedPackage, FetchResult } from "../src/types.ts";
import { CacheMissError, cacheKey, type RequestOptions, type Source } from "../src/http/client.ts";
import { sha256 } from "../src/http/cache.ts";
import { availabilityOf, AVAILABILITY } from "../src/facts/index.ts";
import { BASELINE, BASELINE_PROPERTIES, baselineOf } from "../src/facts/baseline.ts";
import { SIGSTORE, sigstoreOf } from "../src/facts/sigstore.ts";
import { PQC, PQC_LAYERS, pqcOf } from "../src/facts/pqc.ts";
import { POLICIES, POLICY_PROPERTIES, policyOf } from "../src/facts/policies.ts";
import { reportAvailability } from "../src/stages/derived.ts";
import { COVERAGE, PAPER_TABLE_II, THREATS, cellActors, cellLevel, cellSources, coverageOf, levelText, shortLevel } from "../src/facts/coverage.ts";
import { ECOSYSTEMS, SIGNALS } from "../src/types.ts";
import { PypiAdapter, jsonUrl, simpleUrl } from "../src/adapters/pypi.ts";
import { NO_RELEASE_LEFT, NpmAdapter, isSecurityPlaceholder, packumentUrl, slsaClaim, trustEvidence, type Packument } from "../src/adapters/npm.ts";
import { CratesAdapter } from "../src/adapters/crates.ts";
import { RubygemsAdapter } from "../src/adapters/rubygems.ts";
import { GoAdapter, goInfoTime, parseRetractions, retractedVersions } from "../src/adapters/go.ts";
import { compareMavenVersions, deployOrder, latestOf, MavenAdapter, parseListing, pomUrl } from "../src/adapters/maven.ts";
import { PackagistAdapter } from "../src/adapters/packagist.ts";

const CTX = { asOf: new Date("2026-10-01T00:00:00Z") };
const fixture = (name: string) => Bun.file(`test/fixtures/${name}`).text();

type Route = string | { status: number; body?: string };

/** An in-memory `Source`: what `extract` sees, with every request recorded. */
class FakeSource implements Source {
  calls: string[] = [];
  constructor(private routes: Record<string, Route>) {}

  async get(url: string, opts: RequestOptions): Promise<FetchResult> {
    const key = cacheKey(url, opts.method, opts.body);
    this.calls.push(key);
    const route = this.routes[key];
    if (route === undefined) throw new CacheMissError(url);
    const { status, body } = typeof route === "string" ? { status: 200, body: route } : { status: route.status, body: route.body ?? "" };
    return {
      url,
      status,
      body,
      fromCache: true,
      entry: {
        url: key, sha256: sha256(body), bytes: body.length, httpStatus: status, fetchedAt: "2026-10-01T00:00:00Z",
        ecosystem: opts.ecosystem, package: opts.package, path: `mem/${sha256(key).slice(0, 8)}`,
      },
    };
  }

  async getJson<T>(url: string, opts: RequestOptions): Promise<{ data: T | null; res: FetchResult }> {
    const res = await this.get(url, opts);
    return { data: res.status === 404 || res.status === 410 ? null : (JSON.parse(res.body) as T), res };
  }

  postJson<T>(url: string, body: unknown, opts: RequestOptions): Promise<{ data: T | null; res: FetchResult }> {
    return this.getJson<T>(url, { ...opts, method: "POST", body: JSON.stringify(body) });
  }
}

function candidate(ecosystem: EcosystemId, name: string): Candidate {
  const deps = ecosystem === "go" || ecosystem === "maven";
  return { ecosystem, name, layer: "top", rank: 1, rankFrame: deps ? "dependents" : "downloads", downloadCount: deps ? null : 1, dependentCount: deps ? 1 : null };
}

const sig = (pkg: ExtractedPackage, version: string, signal: string) =>
  pkg.versions.find((v) => v.version === version)?.signals.find((s) => s.signal === signal);

function assertConsistentWithFacts(pkg: ExtractedPackage): void {
  for (const v of pkg.versions) {
    expect(v.signals.map((s) => s.signal).sort()).toEqual([...SIGNALS].sort());
    for (const s of v.signals) {
      const fact = availabilityOf(pkg.ecosystem, s.signal);
      const where = `${pkg.ecosystem}/${pkg.name}@${v.version} ${s.signal}`;
      if (fact.availability === "no_mechanism") expect([where, s.value, s.signalSource.startsWith("no_mechanism")]).toEqual([where, "false", true]);
      if (fact.availability === "not_exposed") expect([where, s.value, s.signalSource.startsWith("not_exposed")]).toEqual([where, "unknown", true]);
      if (fact.availability === "observable") expect([where, s.value === "unknown"]).toEqual([where, false]);
      if (s.value === "true") expect([where, s.evidence != null]).toEqual([where, true]);
      // Every value read from the registry names the cached responses it was read from.
      if (!/^(policy|no_mechanism|not_exposed):/.test(s.signalSource)) expect([where, s.responses.length > 0]).toEqual([where, true]);
      for (const r of s.responses) expect([where, r.sha256]).toEqual([where, expect.stringMatching(/^[0-9a-f]{64}$/)]);
    }
  }
}

describe("facts", () => {
  test("cover every ecosystem × signal exactly once", () => {
    expect(AVAILABILITY).toHaveLength(ECOSYSTEMS.length * SIGNALS.length);
    for (const e of ECOSYSTEMS) for (const s of SIGNALS) expect(() => availabilityOf(e, s)).not.toThrow();
  });

  test("the registry baseline covers every ecosystem × property exactly once, each cited", () => {
    expect(BASELINE).toHaveLength(ECOSYSTEMS.length * BASELINE_PROPERTIES.length);
    for (const e of ECOSYSTEMS) for (const p of BASELINE_PROPERTIES) expect(() => baselineOf(e, p.id)).not.toThrow();
    for (const b of BASELINE) {
      expect(b.sources.length).toBeGreaterThan(0);
      for (const c of b.sources) expect(c.quote.length).toBeGreaterThan(0);
      expect(b.note.length).toBeGreaterThan(10);
      if (b.since) expect(b.since).toMatch(/^\d{4}-\d{2}$/);
    }
  });

  test("the Sigstore table covers every ecosystem once, each cited", () => {
    expect(SIGSTORE).toHaveLength(ECOSYSTEMS.length);
    for (const e of ECOSYSTEMS) expect(() => sigstoreOf(e)).not.toThrow();
    for (const s of SIGSTORE) {
      expect(s.sources.length).toBeGreaterThan(0);
      for (const c of s.sources) expect(c.quote.length).toBeGreaterThan(0);
      // A registry that accepts bundles has a start date and says who checks them.
      if (s.status === "yes") expect([s.since, s.registryVerifies]).toEqual([expect.stringMatching(/^\d{4}-\d{2}$/), expect.any(String)]);
      else expect([s.since, s.registryVerifies, s.clients.every((c) => c.verifies === "n/a")]).toEqual([undefined, "n/a", true]);
      expect(s.clients.length).toBeGreaterThan(0);
      for (const c of s.clients) expect(c.sources.length).toBeGreaterThan(0);
    }
  });

  test("the post-quantum table covers every ecosystem × layer once, each cited", () => {
    expect(PQC).toHaveLength(ECOSYSTEMS.length * PQC_LAYERS.length);
    for (const e of ECOSYSTEMS) for (const l of PQC_LAYERS) expect(() => pqcOf(e, l.id)).not.toThrow();
    for (const p of PQC) {
      expect(p.sources.length).toBeGreaterThan(0);
      for (const c of p.sources) expect(c.quote.length).toBeGreaterThan(0);
      expect(p.note.length).toBeGreaterThan(5);
    }
  });

  test("the governance/containment table covers every ecosystem × property once, each cited", () => {
    expect(POLICIES).toHaveLength(ECOSYSTEMS.length * POLICY_PROPERTIES.length);
    for (const e of ECOSYSTEMS) for (const p of POLICY_PROPERTIES) expect(() => policyOf(e, p.id)).not.toThrow();
    for (const b of POLICIES) {
      expect(b.sources.length).toBeGreaterThan(0);
      for (const c of b.sources) expect(c.quote.length).toBeGreaterThan(0);
      expect(b.note.length).toBeGreaterThan(10);
      if (b.since) expect(b.since).toMatch(/^\d{4}-\d{2}$/);
    }
  });

  test("post-quantum cells agree with the Sigstore table", () => {
    // A registry that accepts Sigstore bundles has a (classical) publisher signature and a log.
    for (const s of SIGSTORE.filter((x) => x.status === "yes")) {
      expect(pqcOf(s.ecosystem, "publisher_signature").status).toBe("vulnerable");
      expect(pqcOf(s.ecosystem, "transparency_log").status).toBe("partial");
    }
  });

  test("the coverage matrix covers every ecosystem × entry point once, each cell sourced or marked unsourced", () => {
    expect(COVERAGE).toHaveLength(ECOSYSTEMS.length * THREATS.length);
    for (const e of ECOSYSTEMS) for (const t of THREATS) expect(() => coverageOf(e, t.id)).not.toThrow();
    for (const c of COVERAGE) {
      // Resolving a reference throws when the curated fact it names does not exist.
      expect([c.ecosystem, c.threat, cellSources(c).length > 0 || Boolean(c.unsourced)]).toEqual([c.ecosystem, c.threat, true]);
      if (c.notApplicable) expect(c.mechanisms).toEqual([]);
      for (const m of c.mechanisms) {
        expect(m.restsOn.length).toBeGreaterThan(0);
        // An opt-in mechanism says who has to act; the others name nobody.
        expect([m.name, m.level === "opt-in", m.actors.length > 0]).toEqual([m.name, m.level === "opt-in", m.level === "opt-in"]);
        if (m.measured && m.measured !== "token_lockout") expect(reportAvailability(c.ecosystem, m.measured).availability).not.toBe("no_mechanism");
      }
    }
  });

  test("a coverage cell takes its strongest mechanism, and an opt-in cell names who acts", () => {
    expect(cellLevel(coverageOf("go", "F"))).toBe("enforced");
    expect(cellLevel(coverageOf("go", "A"))).toBe("n/a");
    expect(cellLevel(coverageOf("crates", "G"))).toBe("none");
    expect([cellLevel(coverageOf("npm", "D")), cellActors(coverageOf("npm", "D"))]).toEqual(["opt-in", ["maintainer", "consumer"]]);
    expect(levelText("opt-in", ["maintainer", "consumer"])).toBe("opt-in (maintainer, consumer)");
    expect(levelText("partial")).toBe("partial (registry)");
  });

  test("coverage follows the paper's definition: only prevention or rejection before install counts", () => {
    // Login-only 2FA is partial; trusted publishing alone does not count while tokens work.
    expect(shortLevel(coverageOf("pypi", "A"))).toBe("partial R");
    expect(coverageOf("pypi", "A").excluded!.map((x) => x.name)).toContain("Trusted publishing");
    // A provenance attestation prevents nothing, so (B) is none for the Sigstore registries.
    for (const e of ["npm", "pypi", "rubygems", "maven"] as const) expect(cellLevel(coverageOf(e, "B"))).toBe("none");
    // No build step to poison where the registry serves the tagged repository content.
    for (const e of ["go", "packagist"] as const) expect([cellLevel(coverageOf(e, "C")), coverageOf(e, "C").note]).toEqual(["n/a", expect.stringContaining("By construction")]);
    // Index hashes from the mirror's own index do not count against a tampered mirror.
    expect(cellLevel(coverageOf("pypi", "F"))).toBe("none");
    expect(cellLevel(coverageOf("maven", "G"))).toBe("enforced");
    // Every cell of the paper's Table II is compared.
    for (const e of ECOSYSTEMS) for (const t of THREATS) expect(PAPER_TABLE_II[e][t.id]).toBeString();
  });

  test("every ecosystem has a curated source binding, each cited", () => {
    for (const s of SIGSTORE) {
      expect(["signed claim", "registry record", "by construction", "none"]).toContain(s.sourceBinding.kind);
      expect(s.sourceBinding.sources.length).toBeGreaterThan(0);
    }
    expect(sigstoreOf("go").sourceBinding.kind).toBe("by construction");
    expect(sigstoreOf("crates").sourceBinding.kind).toBe("registry record");
  });

  test("Sigstore facts agree with the signal availability they explain", () => {
    // Every registry that accepts bundles measures them as a publisher signature.
    for (const s of SIGSTORE.filter((x) => x.status === "yes")) {
      expect([s.ecosystem, availabilityOf(s.ecosystem, "artifact_signature").availability]).not.toEqual([s.ecosystem, "no_mechanism"]);
    }
  });
});

describe("PyPI extract", () => {
  /** Every attested file's provenance URL answers with `provenance` (default: the real capture). */
  async function sigstoreRoutes(provenance?: Route) {
    const simple = await fixture("pypi-simple-sigstore.json");
    const body = provenance ?? (await fixture("pypi-provenance-sigstore.json"));
    const routes: Record<string, Route> = {
      [simpleUrl("sigstore")]: simple,
      [jsonUrl("sigstore")]: JSON.stringify({ info: { version: "4.5.0", project_urls: { Source: "https://github.com/sigstore/sigstore-python" } } }),
    };
    for (const f of JSON.parse(simple).files) if (f.provenance) routes[f.provenance] = body;
    return new FakeSource(routes);
  }

  test("a publish attestation is a signature and a source link, but not SLSA provenance", async () => {
    const pkg = await new PypiAdapter().extract(candidate("pypi", "sigstore"), await sigstoreRoutes(), CTX);

    expect(pkg.latestVersion).toBe("4.5.0");
    expect(pkg.repositoryUrl).toBe("https://github.com/sigstore/sigstore-python");
    expect(pkg.maintainerCount).toBeNull();
    expect(sig(pkg, "4.5.0", "artifact_signature")!.evidence).toContain("(2/2 files attested)");
    expect(sig(pkg, "4.5.0", "build_provenance")!.value).toBe("false");
    expect(sig(pkg, "4.5.0", "source_link")!.evidence).toMatch(/sigstore-python@[0-9a-f]{40}$/);
    expect(sig(pkg, "4.5.0", "identity_publish")!.evidence).toBe("GitHub sigstore/sigstore-python release.yml");
    expect(sig(pkg, "4.5.0", "registry_integrity")!.value).toBe("false");
    // PyPI's 2FA mandate is registry policy, not something the release shows.
    expect(sig(pkg, "4.5.0", "mfa_enforced")!.value).toBe("unknown");
    assertConsistentWithFacts(pkg);
  });

  test("an SLSA predicate in the provenance object is build provenance", async () => {
    const statement = Buffer.from(JSON.stringify({ predicateType: "https://slsa.dev/provenance/v1" })).toString("base64");
    const prov = JSON.stringify({ version: 1, attestation_bundles: [{ publisher: { kind: "GitHub" }, attestations: [{ envelope: { statement } }] }] });
    const pkg = await new PypiAdapter().extract(candidate("pypi", "sigstore"), await sigstoreRoutes(prov), CTX);
    expect(sig(pkg, "4.5.0", "build_provenance")!.value).toBe("true");
  });

  test("an attested release whose provenance object is gone is unknown, not false", async () => {
    const pkg = await new PypiAdapter().extract(candidate("pypi", "sigstore"), await sigstoreRoutes({ status: 404 }), CTX);
    expect(sig(pkg, "4.5.0", "build_provenance")!.value).toBe("unknown");
    expect(sig(pkg, "4.5.0", "source_link")!.value).toBe("unknown");
    expect(sig(pkg, "4.5.0", "artifact_signature")!.value).toBe("true");
  });

  test("an unattested release is a real negative for provenance but unknown for identity", async () => {
    const src = new FakeSource({
      [simpleUrl("ruff")]: await fixture("pypi-simple-ruff.json"),
      [jsonUrl("ruff")]: JSON.stringify({ info: { version: "0.16.3" } }),
    });
    const pkg = await new PypiAdapter().extract(candidate("pypi", "ruff"), src, CTX);

    expect(sig(pkg, "0.16.3", "build_provenance")!.value).toBe("false");
    expect(sig(pkg, "0.16.3", "identity_publish")!.value).toBe("unknown");
    expect(pkg.withdrawals).toEqual([{ kind: "yanked", versionsInWindow: expect.any(Number), withdrawn: expect.any(Array), releasedAt: expect.any(Object) }]);
    // Without a provenance URL there is no provenance object, so the negative rests on the index.
    expect(sig(pkg, "0.16.3", "build_provenance")!.responses.map((r) => r.url)).toEqual([simpleUrl("ruff")]);
    assertConsistentWithFacts(pkg);
  });

  test("a project PyPI does not have is an error, not an empty package", async () => {
    const src = new FakeSource({ [simpleUrl("nope")]: { status: 404 }, [jsonUrl("nope")]: { status: 404 } });
    await expect(new PypiAdapter().extract(candidate("pypi", "nope"), src, CTX)).rejects.toThrow(/no project/);
  });

  test("extract makes exactly the requests fetch made", async () => {
    const routes = {
      [simpleUrl("ruff")]: await fixture("pypi-simple-ruff.json"),
      [jsonUrl("ruff")]: JSON.stringify({ info: { version: "0.16.3" } }),
    };
    const a = new FakeSource(routes);
    const b = new FakeSource(routes);
    await new PypiAdapter().fetch(candidate("pypi", "ruff"), a, CTX);
    await new PypiAdapter().extract(candidate("pypi", "ruff"), b, CTX);
    expect(b.calls).toEqual(a.calls);
  });
});

/** An npm attestations response whose SLSA v1 statement names a repository, commit and workflow. */
function npmAttestations(repo: string, commit: string, workflow: string): string {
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
      { predicateType: "https://slsa.dev/provenance/v1", bundle: { dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString("base64") } } },
    ],
  });
}

describe("npm extract", () => {
  /** The packument fixture, and a synthetic attestations response for every attested version. */
  async function npmRoutes(name: string) {
    const body = await fixture(`npm-packument-${name}.json`);
    const routes: Record<string, Route> = { [packumentUrl(name)]: body };
    for (const m of Object.values((JSON.parse(body) as Packument).versions ?? {}) as Array<{ dist?: { attestations?: { url?: string } } }>) {
      const url = m.dist?.attestations?.url;
      if (url) routes[url] = npmAttestations(`https://github.com/x/${name}`, "a".repeat(40), ".github/workflows/release.yml");
    }
    return routes;
  }

  test("trusted publishing and provenance are read per version", async () => {
    const src = new FakeSource(await npmRoutes("sigstore"));
    const pkg = await new NpmAdapter().extract(candidate("npm", "sigstore"), src, CTX);

    expect(pkg.latestVersion).toBe("5.0.0");
    expect(pkg.repositoryUrl).toBe("https://github.com/sigstore/sigstore-js");
    expect(sig(pkg, "5.0.0", "identity_publish")).toMatchObject({ value: "true" });
    expect(sig(pkg, "5.0.0", "build_provenance")!.evidence).toContain("slsa.dev/provenance/v1");
    expect(sig(pkg, "5.0.0", "artifact_signature")!.value).toBe("true");
    expect(sig(pkg, "5.0.0", "source_link")!.value).toBe("true");
    expect(sig(pkg, "5.0.0", "mfa_enforced")!.value).toBe("unknown");
    // The SLSA statement's repository, commit and workflow are kept apart.
    expect(pkg.versions.find((v) => v.version === "5.0.0")!.claim).toEqual({ repository: "https://github.com/x/sigstore", commit: "a".repeat(40), workflow: ".github/workflows/release.yml@refs/tags/v1" });
    assertConsistentWithFacts(pkg);
  });

  test("an SLSA v0.2 statement names the source through its config source", () => {
    const statement = { predicate: { invocation: { configSource: { uri: "git+https://github.com/o/r@refs/heads/main", digest: { sha1: "b".repeat(40) }, entryPoint: ".github/workflows/p.yml" } } } };
    const data = { attestations: [{ predicateType: "https://slsa.dev/provenance/v0.2", bundle: { dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString("base64") } } }] };
    expect(slsaClaim(data)).toEqual({ repository: "https://github.com/o/r", commit: "b".repeat(40), workflow: ".github/workflows/p.yml" });
    expect(slsaClaim({ attestations: [] })).toBeNull();
  });

  test("a registry signature is not a publisher signature", async () => {
    const src = new FakeSource(await npmRoutes("chalk"));
    const pkg = await new NpmAdapter().extract(candidate("npm", "chalk"), src, CTX);

    expect(sig(pkg, "6.0.0", "registry_integrity")!.value).toBe("true");
    expect(sig(pkg, "6.0.0", "artifact_signature")!.value).toBe("false");
    expect(sig(pkg, "6.0.0", "source_link")!.value).toBe("false");
    expect(sig(pkg, "6.0.0", "build_provenance")!.value).toBe("false");
    expect(sig(pkg, "6.0.0", "identity_publish")!.value).toBe("false");
    assertConsistentWithFacts(pkg);
  });

  test("unpublished versions are read from the time map, deprecated ones from the manifest", async () => {
    const doc = {
      "dist-tags": { latest: "2.0.0" },
      time: {
        created: "2023-01-01T00:00:00Z",
        modified: "2026-09-01T00:00:00Z",
        "1.0.0": "2023-06-01T00:00:00Z",
        "1.1.0": "2025-01-01T00:00:00Z",
        "1.1.1": "2025-09-08T13:00:00Z",
        "2.0.0": "2026-02-01T00:00:00Z",
      },
      versions: { "1.0.0": { deprecated: "old" }, "1.1.0": { deprecated: "use 2.x" }, "2.0.0": {} },
    };
    const routes: Record<string, Route> = { [packumentUrl("w")]: JSON.stringify(doc) };
    const pkg = await new NpmAdapter().extract(candidate("npm", "w"), new FakeSource(routes), CTX);
    // 1.0.0 predates the window; 1.1.1 was unpublished and survives only in `time`.
    expect(pkg.withdrawals).toEqual([
      // The release time of an unpublished version is what advisory timing is measured from.
      { kind: "unpublished", versionsInWindow: 3, withdrawn: ["1.1.1"], releasedAt: { "1.1.1": "2025-09-08T13:00:00Z" } },
      { kind: "deprecated", versionsInWindow: 3, withdrawn: ["1.1.0"], releasedAt: { "1.1.0": "2025-01-01T00:00:00Z" } },
    ]);
  });

  test("MFA is registry policy, so a release's value is not exposed and costs no request", async () => {
    const src = new FakeSource(await npmRoutes("sigstore"));
    const pkg = await new NpmAdapter().extract(candidate("npm", "sigstore"), src, CTX);
    expect(sig(pkg, "5.0.0", "mfa_enforced")).toMatchObject({ value: "unknown", evidence: null, responses: [] });
    // The packument, then one attestations response per kept attested release: nothing for MFA.
    expect(src.calls.filter((c) => !c.includes("/-/npm/v1/attestations/"))).toEqual([packumentUrl("sigstore")]);
  });

  test("npm's security holding package is a placeholder, a 5.0.0-security backport is not", () => {
    expect(["0.0.1-security", "0.0.1-security.0", "0.0.1-security.12"].every(isSecurityPlaceholder)).toBe(true);
    expect(["5.0.0-security.0", "0.0.2-security", "0.0.1-securityfix", "1.0.0"].some(isSecurityPlaceholder)).toBe(false);
  });

  /** A package npm took down: its releases unpublished, the holding package published (twice). */
  const takenDown = {
    "dist-tags": { latest: "0.0.1-security.0" },
    time: {
      created: "2025-11-12T11:00:00Z",
      modified: "2025-11-12T12:00:00Z",
      "1.0.0": "2025-11-12T11:00:00Z",
      "0.0.1-security": "2025-11-12T11:30:00Z",
      "0.0.1-security.0": "2025-11-12T11:45:00Z",
    },
    versions: { "0.0.1-security.0": { description: "security holding package" } },
  };

  test("a package with only the holding package left is no package: no versions, withdrawals or trust", async () => {
    const src = new FakeSource({ [packumentUrl("gone")]: JSON.stringify(takenDown) });
    const pkg = await new NpmAdapter().extract(candidate("npm", "gone"), src, CTX);
    expect(pkg.notPackage).toBe(NO_RELEASE_LEFT);
    expect(pkg.versions).toEqual([]);
    expect(pkg.latestVersion).toBeNull();
    expect(pkg.withdrawals).toEqual([]);
    expect(pkg.trust).toBeNull();
  });

  test("placeholders are neither latest nor withdrawn when real releases remain", async () => {
    const doc = {
      ...takenDown,
      "dist-tags": { latest: "1.0.0" },
      time: { ...takenDown.time, "1.1.0": "2025-11-12T11:10:00Z" },
      versions: { "1.0.0": {}, "0.0.1-security.0": {} },
    };
    const pkg = await new NpmAdapter().extract(candidate("npm", "mixed"), new FakeSource({ [packumentUrl("mixed")]: JSON.stringify(doc) }), CTX);
    expect(pkg.notPackage).toBeUndefined();
    expect(pkg.latestVersion).toBe("1.0.0");
    // 1.1.0 was unpublished by its publisher; the placeholder `0.0.1-security` was npm's.
    expect(pkg.withdrawals?.find((w) => w.kind === "unpublished")?.withdrawn).toEqual(["1.1.0"]);
  });

  test("trust evidence follows pnpm on the paper's ladder: trusted publisher needs provenance, an approver is a staged publish", () => {
    const att = { attestations: { url: "u", provenance: { predicateType: "https://slsa.dev/provenance/v1" } } };
    expect(trustEvidence({ _npmUser: { approver: { name: "x" } } })).toBe("staged_publish");
    expect(trustEvidence({ _npmUser: { trustedPublisher: { id: "github" } }, dist: att })).toBe("trusted_publisher_source");
    expect(trustEvidence({ _npmUser: { trustedPublisher: { id: "github" } } })).toBe("none");
    // npm provenance is an SLSA statement naming the source.
    expect(trustEvidence({ dist: att })).toBe("source_named");
    expect(trustEvidence({ dist: { attestations: { url: "u" } } })).toBe("signed");
    expect(trustEvidence({})).toBe("none");
  });

  test("a latest release without the trusted publisher an earlier one had is a downgrade", async () => {
    const tp = { _npmUser: { trustedPublisher: { id: "github" } }, dist: { attestations: { url: "u", provenance: { predicateType: "https://slsa.dev/provenance/v1" } } } };
    const doc = {
      "dist-tags": { latest: "2.0.1" },
      time: { "1.0.0": "2025-01-01T00:00:00Z", "2.0.0": "2025-06-01T00:00:00Z", "2.0.1": "2025-09-08T13:00:00Z", "3.0.0-rc.1": "2025-08-01T00:00:00Z" },
      versions: { "1.0.0": {}, "2.0.0": tp, "2.0.1": {}, "3.0.0-rc.1": tp },
    };
    const pkg = await new NpmAdapter().extract(candidate("npm", "d"), new FakeSource({ [packumentUrl("d")]: JSON.stringify(doc), u: npmAttestations("https://github.com/o/d", "c".repeat(40), "w.yml") }), CTX);
    expect(pkg.trust).toEqual({ latest: "none", prior: "trusted_publisher_source", priorVersion: "2.0.0" });
  });

  test("extract makes exactly the requests fetch made", async () => {
    const routes = await npmRoutes("sigstore");
    const a = new FakeSource(routes);
    const b = new FakeSource(routes);
    await new NpmAdapter().fetch(candidate("npm", "sigstore"), a, CTX);
    await new NpmAdapter().extract(candidate("npm", "sigstore"), b, CTX);
    expect(b.calls).toEqual(a.calls);
  });
});

describe("crates.io extract", () => {
  async function routes(name: string, file: string, defaultVersion: string, crate: Record<string, unknown> = {}) {
    // The fixture was captured with a smaller page size; end the walk at its last page.
    const page = JSON.parse(await fixture(file));
    page.meta.next_page = null;
    return new FakeSource({
      [`https://crates.io/api/v1/crates/${name}/versions?per_page=100&sort=date`]: JSON.stringify(page),
      [`https://crates.io/api/v1/crates/${name}?include=default_version`]: JSON.stringify({ crate: { default_version: defaultVersion, repository: "https://github.com/x/y", ...crate } }),
      [`https://crates.io/api/v1/crates/${name}/owners`]: JSON.stringify({ users: [{ kind: "user" }, { kind: "team" }] }),
    });
  }

  test("trustpub_data is the direct observation of trusted publishing", async () => {
    const pkg = await new CratesAdapter().extract(candidate("crates", "bon"), await routes("bon", "crates-versions-bon.json", "3.9.3"), CTX);
    expect(sig(pkg, "3.9.3", "identity_publish")!.evidence).toContain("github:elastio/bon");
    expect(sig(pkg, "3.9.3", "artifact_signature")).toMatchObject({ value: "false" });
    expect(sig(pkg, "3.9.3", "source_link")!.evidence).toMatch(/^elastio\/bon@[0-9a-f]{40} \(run \d+\)$/);
    expect(pkg.maintainerCount).toBe(1);
    assertConsistentWithFacts(pkg);
  });

  test("Trusted Publishing Only mode is read from the crate; without the field it is unknown", async () => {
    const on = await new CratesAdapter().extract(candidate("crates", "bon"), await routes("bon", "crates-versions-bon.json", "3.9.3", { trustpub_only: true }), CTX);
    expect(on.tokenLockout).toBe("true");
    const missing = await new CratesAdapter().extract(candidate("crates", "bon"), await routes("bon", "crates-versions-bon.json", "3.9.3"), CTX);
    expect(missing.tokenLockout).toBe("unknown");
    // The trust history reads every version's trustpub_data: the latest is a trusted publisher.
    expect(on.trust?.latest).toBe("trusted_publisher");
  });

  test("a token-published crate is a real negative", async () => {
    const pkg = await new CratesAdapter().extract(candidate("crates", "serde"), await routes("serde", "crates-versions-serde.json", "1.0.229"), CTX);
    expect(sig(pkg, "1.0.229", "identity_publish")!.value).toBe("false");
    expect(sig(pkg, "1.0.229", "source_link")!.value).toBe("false");
    assertConsistentWithFacts(pkg);
  });
});

describe("Maven latest", () => {
  test("versions order by number, then qualifier", () => {
    expect(["1.0.3", "1.2", "1.10", "1.9.13", "2.0.SP1", "2.0"].sort(compareMavenVersions)).toEqual(["1.0.3", "1.2", "1.9.13", "1.10", "2.0", "2.0.SP1"]);
  });

  test("the newest POM among the candidates wins, ties to the highest version", async () => {
    const dates: Record<string, string | null> = { "1.0.3": "2005-09-20T05:47:00Z", "1.2": "2006-05-01T00:00:00Z", "1.1": null };
    const dateOf = async (v: string) => dates[v] ?? null;
    // Directory listing ties left the metadata order: 1.0.3 last.
    expect(await latestOf(["1.1", "1.2", "1.0.3"], ["1.1", "1.2", "1.0.3"], dateOf)).toBe("1.2");
    // A 2004 timestamp version is the highest number, but an older POM.
    expect(await latestOf(["20040616", "3.2.2"], ["3.2.2", "20040616"], async (v) => (v === "3.2.2" ? "2015-11-12T00:00:00Z" : "2005-01-01T00:00:00Z"))).toBe("3.2.2");
    // One candidate: no request.
    let asked = 0;
    expect(await latestOf(["1.0", "2.0"], ["1.0", "2.0"], async () => (asked++, null))).toBe("2.0");
    expect(asked).toBe(0);
  });
});

describe("RubyGems extract", () => {
  test("MFA metadata and Sigstore attestations are read per version", async () => {
    const versions = JSON.parse(await fixture("rubygems-versions-rails.json")) as Array<{ number: string }>;
    const bundle = await fixture("rubygems-attestations-rails.json");
    const routes: Record<string, Route> = {
      "https://rubygems.org/api/v1/versions/rails.json": JSON.stringify(versions),
      "https://rubygems.org/api/v1/gems/rails.json": JSON.stringify({ version: "8.1.3.1", source_code_uri: "https://github.com/rails/rails/tree/v8.1.3.1" }),
      "https://rubygems.org/api/v1/gems/rails/owners.json": JSON.stringify([{}, {}, {}]),
    };
    const tpPage = await fixture("rubygems-page-rails-8.1.3.1.html");
    const userPage = await fixture("rubygems-page-rails-7.0.0.html");
    const oldPage = await fixture("rubygems-page-rails-4.0.0.html");
    const oldest = versions.at(-1)!.number;
    for (const v of versions) {
      routes[`https://rubygems.org/api/v1/attestations/rails-${v.number}.json`] = v.number === "8.1.3.1" ? bundle : "[]";
      routes[`https://rubygems.org/gems/rails/versions/${v.number}`] = v.number === "8.1.3.1" ? tpPage : v.number === oldest ? oldPage : userPage;
    }
    const pkg = await new RubygemsAdapter().extract(candidate("rubygems", "rails"), new FakeSource(routes), CTX);

    expect(pkg.latestVersion).toBe("8.1.3.1");
    expect(pkg.repositoryUrl).toBe("https://github.com/rails/rails");
    expect(pkg.maintainerCount).toBe(3);
    expect(sig(pkg, "8.1.3.1", "mfa_enforced")!.value).toBe("true");
    // The page names the trusted publisher.
    expect(sig(pkg, "8.1.3.1", "identity_publish")).toMatchObject({ value: "true", evidence: expect.stringContaining("GitHub Actions rails/rails") });
    expect(sig(pkg, "8.1.3.1", "transparency_log")!.evidence).toMatch(/Rekor logIndex \d+/);
    expect(sig(pkg, "8.1.3.1", "source_link")!.evidence).toMatch(/^https:\/\/github.com\/rails\/rails@[0-9a-f]{40}$/);
    // A bare message signature carries no SLSA statement.
    expect(sig(pkg, "8.1.3.1", "build_provenance")!.value).toBe("false");
    // The attested latest release, its certificate naming the source, is the trusted-publisher level, and nothing before it is stronger.
    expect(pkg.trust).toEqual({ latest: "trusted_publisher_source", prior: "none", priorVersion: null });
    const claim = pkg.versions.find((v) => v.version === "8.1.3.1")!.claim!;
    expect([claim.repository, claim.commit?.length, claim.workflow]).toEqual(["https://github.com/rails/rails", 40, expect.stringContaining(".github/workflows/")]);
    const older = pkg.versions.find((v) => !v.isLatest)!;
    // An empty attestation list: no Sigstore signature, but a gem-cert one is invisible.
    expect(older.signals.find((s) => s.signal === "artifact_signature")!.value).toBe("unknown");
    expect(older.signals.find((s) => s.signal === "source_link")!.value).toBe("false");
    // A user push is an API-key push: a real negative, unlike a missing attestation.
    expect(older.signals.find((s) => s.signal === "identity_publish")).toMatchObject({ value: "false", evidence: "pushed with a user API key" });
    assertConsistentWithFacts(pkg);
  });
});

describe("Go extract", () => {
  test("sumdb inclusion and proxy Origin are read for the kept versions", async () => {
    const latest = await fixture("go-latest-gorilla-mux.json");
    const src = new FakeSource({
      "https://proxy.golang.org/github.com/gorilla/mux/@v/list": "v1.8.0\nv1.8.1\nv1.9.0-rc.1\n",
      "https://proxy.golang.org/github.com/gorilla/mux/@latest": latest,
      "https://proxy.golang.org/github.com/gorilla/mux/@v/v1.8.0.info": JSON.stringify({ Version: "v1.8.0", Time: "2020-08-17T07:28:15Z" }),
      "https://proxy.golang.org/github.com/gorilla/mux/@v/v1.8.1.info": latest,
      "https://sum.golang.org/lookup/github.com/gorilla/mux@v1.8.1": await fixture("go-sumdb-gorilla-mux.txt"),
      "https://proxy.golang.org/github.com/gorilla/mux/@v/v1.8.1.mod": "module github.com/gorilla/mux\n\ngo 1.20\n",
    });
    const pkg = await new GoAdapter().extract(candidate("go", "github.com/gorilla/mux"), src, CTX);
    expect(pkg.withdrawals).toEqual([{ kind: "retracted", versionsInWindow: null, withdrawn: [] }]);

    expect(pkg.latestVersion).toBe("v1.8.1");
    expect(pkg.repositoryUrl).toBe("https://github.com/gorilla/mux");
    expect(pkg.versions).toHaveLength(1);
    expect(pkg.versions[0]!.quarterAnchor?.split(",")[0]).toBe("2024Q1");
    expect(sig(pkg, "v1.8.1", "transparency_log")!.value).toBe("true");
    expect(sig(pkg, "v1.8.1", "source_link")!.evidence).toContain("b4617d0b9670ad14039b2739167fd35a60f557c5");
    expect(sig(pkg, "v1.8.1", "registry_integrity")!.value).toBe("true");
    assertConsistentWithFacts(pkg);
  });

  test("treats Go's zero time (0001-01-01) as undated rather than year 1 AD", () => {
    expect(goInfoTime("0001-01-01T00:00:00Z")).toBeNull();
    expect(goInfoTime("0001-01-01T00:00:00.000Z")).toBeNull();
    expect(goInfoTime("2025-01-01T00:00:00Z")).toBe("2025-01-01T00:00:00Z");
    expect(goInfoTime(undefined)).toBeNull();
  });

  test("retract directives: single versions, ranges, blocks and comments", () => {
    const gomod = [
      "module example.com/m",
      "",
      "retract v1.0.1 // published by mistake",
      "retract [v1.2.0, v1.2.3]",
      "retract (",
      "\tv1.5.0 // broken build",
      "\t[v2.0.0, v2.0.1]",
      ")",
    ].join("\n");
    expect(parseRetractions(gomod)).toEqual([
      { low: "v1.0.1", high: "v1.0.1" },
      { low: "v1.2.0", high: "v1.2.3" },
      { low: "v1.5.0", high: "v1.5.0" },
      { low: "v2.0.0", high: "v2.0.1" },
    ]);
    const tags = ["v1.0.0", "v1.0.1", "v1.2.0", "v1.2.2", "v1.2.4", "v1.5.0", "v2.0.1", "v2.1.0"];
    expect(retractedVersions(gomod, tags)).toEqual(["v1.0.1", "v1.2.0", "v1.2.2", "v1.5.0", "v2.0.1"]);
  });

  test("a module the proxy cannot serve is an error", async () => {
    const src = new FakeSource({
      "https://proxy.golang.org/example.com/gone/@v/list": { status: 410 },
      "https://proxy.golang.org/example.com/gone/@latest": { status: 410 },
    });
    await expect(new GoAdapter().extract(candidate("go", "example.com/gone"), src, CTX)).rejects.toThrow(/cannot serve/);
  });

  test("falls back to the highest stable tag in @v/list when @latest returns 404", async () => {
    const src = new FakeSource({
      "https://proxy.golang.org/github.com/example/gone-repo/@v/list": "v0.1.0\nv0.7.0\nv1.0.0-rc1\n",
      "https://proxy.golang.org/github.com/example/gone-repo/@latest": { status: 404 },
      "https://proxy.golang.org/github.com/example/gone-repo/@v/v0.7.0.info": { status: 404 },
      "https://proxy.golang.org/github.com/example/gone-repo/@v/v0.1.0.info": { status: 404 },
      "https://sum.golang.org/lookup/github.com/example/gone-repo@v0.7.0": "48630086\ngithub.com/example/gone-repo v0.7.0 h1:abc=\n",
    });
    const pkg = await new GoAdapter().extract(candidate("go", "github.com/example/gone-repo"), src, CTX);
    expect(pkg.latestVersion).toBe("v0.7.0");
    expect(pkg.versions).toHaveLength(1);
    expect(pkg.versions[0]!.isLatest).toBe(true);
    expect(sig(pkg, "v0.7.0", "registry_integrity")!.value).toBe("true");
    expect(sig(pkg, "v0.7.0", "source_link")!.value).toBe("unknown");
    assertConsistentWithFacts(pkg);
  });
});

describe("Maven extract", () => {
  const ga = "org.example:lib";
  const base = "https://repo1.maven.org/maven2/org/example/lib";
  const dates: Record<string, string> = {
    "1.0": "Thu, 01 Jun 2023 10:00:00 GMT",
    "1.1": "Thu, 01 Aug 2024 10:00:00 GMT",
    "2.0-alpha1": "Mon, 01 Sep 2025 10:00:00 GMT",
    "1.2": "Mon, 15 Sep 2025 10:00:00 GMT",
  };

  test("anchors come from Last-Modified; signatures from HEAD probes; latest is the newest stable", async () => {
    const routes: Record<string, Route> = {
      [`${base}/maven-metadata.xml`]: `<metadata><versioning><release>2.0-alpha1</release><versions>${Object.keys(dates).map((v) => `<version>${v}</version>`).join("")}</versions></versioning></metadata>`,
      // No listing: the metadata order stands.
      [`${base}/`]: { status: 404, body: "" },
    };
    for (const [v, lm] of Object.entries(dates)) {
      routes[`HEAD ${pomUrl(ga, v)}`] = JSON.stringify({ "last-modified": lm });
      routes[`HEAD ${pomUrl(ga, v)}.asc`] = "{}";
      routes[`${pomUrl(ga, v)}.sigstore.json`] = v === "1.2" ? "{}" : { status: 404, body: "" };
      routes[`HEAD ${base}/${v}/lib-${v}.jar.build.slsa`] = v === "1.1" ? "{}" : { status: 404, body: "{}" };
    }
    const pkg = await new MavenAdapter().extract(candidate("maven", ga), new FakeSource(routes), CTX);

    expect(pkg.latestVersion).toBe("1.2");
    expect(pkg.versions.map((v) => [v.version, v.quarterAnchor])).toEqual([
      ["1.0", "2024Q1,2024Q2"],
      ["1.1", "2024Q3,2024Q4,2025Q1,2025Q2"],
      ["1.2", "2025Q3,2025Q4,2026Q1,2026Q2,2026Q3"],
    ]);
    expect(sig(pkg, "1.0", "artifact_signature")!.value).toBe("true");
    expect(sig(pkg, "1.0", "transparency_log")!.value).toBe("false");
    expect(sig(pkg, "1.2", "transparency_log")!.value).toBe("true");
    expect(sig(pkg, "1.1", "build_provenance")!.value).toBe("true");
    expect(sig(pkg, "1.1", "source_link")!.value).toBe("true");
    expect(sig(pkg, "1.0", "source_link")!.value).toBe("false");
    assertConsistentWithFacts(pkg);
  });

  test("the directory listing puts versions in deploy order, so a version-sorted metadata list cannot pick an old build", () => {
    const listing = `<pre id="contents">
<a href="../">../</a>
<a href="1.0/" title="1.0/">1.0/</a>                         -         -
<a href="3.2.2/" title="3.2.2/">3.2.2/</a>                   2015-11-12 21:53         -
<a href="20040616/" title="20040616/">20040616/</a>          2005-11-08 22:31         -
</pre>`;
    const deployed = parseListing(listing);
    expect(deployed).toEqual(new Map([["1.0", null], ["3.2.2", "2015-11-12T21:53:00Z"], ["20040616", "2005-11-08T22:31:00Z"]]));
    expect(deployOrder(["1.0", "3.2.2", "20040616"], deployed)).toEqual(["1.0", "20040616", "3.2.2"]);
    expect(deployOrder(["1.0", "3.2.2", "20040616"], null)).toEqual(["1.0", "3.2.2", "20040616"]);
  });

  test("a release without a POM signature is checked for a jar signature, and only then", async () => {
    const routes: Record<string, Route> = {
      [`${base}/maven-metadata.xml`]: "<metadata><versioning><versions><version>1.0</version><version>1.1</version></versions></versioning></metadata>",
      [`${base}/`]: '<a href="1.0/" title="1.0/">1.0/</a>   2025-01-01 10:00   -\n<a href="1.1/" title="1.1/">1.1/</a>   2025-02-01 10:00   -',
    };
    for (const v of ["1.0", "1.1"]) {
      routes[`HEAD ${pomUrl(ga, v)}`] = JSON.stringify({ "last-modified": v === "1.0" ? "Wed, 01 Jan 2025 10:00:00 GMT" : "Sat, 01 Feb 2025 10:00:00 GMT" });
      routes[`HEAD ${pomUrl(ga, v)}.asc`] = v === "1.0" ? "{}" : { status: 404, body: "{}" };
      routes[`${pomUrl(ga, v)}.sigstore.json`] = { status: 404, body: "" };
      routes[`HEAD ${base}/${v}/lib-${v}.jar.build.slsa`] = { status: 404, body: "{}" };
    }
    routes[`HEAD ${base}/1.1/lib-1.1.jar.asc`] = "{}";
    const src = new FakeSource(routes);
    const pkg = await new MavenAdapter().extract(candidate("maven", ga), src, CTX);
    expect(sig(pkg, "1.1", "artifact_signature")).toMatchObject({ value: "true", evidence: `${base}/1.1/lib-1.1.jar.asc` });
    expect(src.calls).not.toContain(`HEAD ${base}/1.0/lib-1.0.jar.asc`);
  });
});

describe("Packagist extract", () => {
  test("falls back to default-branch when a package has no tagged releases", async () => {
    const src = new FakeSource({ "https://packagist.org/packages/monolog/monolog.json": await fixture("packagist-monolog.json") });
    const pkg = await new PackagistAdapter().extract(candidate("packagist", "monolog/monolog"), src, CTX);
    // The trimmed fixture kept only dev branches; `dev-main` is marked default-branch.
    expect(pkg.versions).toHaveLength(1);
    expect(pkg.latestVersion).toBe("dev-main");
    expect(pkg.versions[0]!.isLatest).toBe(true);
    expect(pkg.versions[0]!.quarterAnchor).toBeNull();
    expect(pkg.repositoryUrl).toBe("https://github.com/Seldaek/monolog");
    assertConsistentWithFacts(pkg);
  });

  test("tagged releases ignore branch aliases and carry no-mechanism signals", async () => {
    const doc = { package: { maintainers: [{}], repository: "https://github.com/php-fig/log", versions: {
      "dev-master": { time: "2026-01-01T00:00:00+00:00" },
      "3.0.2": { time: "2024-09-11T13:17:53+00:00", source: { url: "https://github.com/php-fig/log.git", reference: "f16e1d5863e37f8d8c2a01719f5b34baa2b714d3" } },
      "3.0.1": { time: "2024-08-21T13:31:24+00:00" },
      "3.0.0": { time: "2021-07-14T16:46:02+00:00" },
    } } };
    const src = new FakeSource({ "https://packagist.org/packages/psr/log.json": JSON.stringify(doc) });
    const pkg = await new PackagistAdapter().extract(candidate("packagist", "psr/log"), src, CTX);
    expect(pkg.latestVersion).toBe("3.0.2");
    expect(sig(pkg, "3.0.2", "source_link")!.evidence).toBe("https://github.com/php-fig/log.git@f16e1d5863e37f8d8c2a01719f5b34baa2b714d3");
    expect(sig(pkg, "3.0.0", "source_link")!.value).toBe("false");
    // 3.0.1 is superseded within its quarter, so it anchors nothing and is not kept.
    expect(pkg.versions.map((v) => v.version)).toEqual(["3.0.0", "3.0.2"]);
    assertConsistentWithFacts(pkg);
  });
});
