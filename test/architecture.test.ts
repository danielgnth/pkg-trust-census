/**
 * Architectural & contract invariants enforcing the 4-layer Microkernel + Hexagonal design:
 *  1. `src/core/` is 100% ecosystem-agnostic (zero registry-specific parsers, version rules, or tables).
 *  2. `src/` never imports `src-unverified/` (report + charts, outside verification scope), and
 *     `src-unverified/` imports nothing from `src/` but the dependency-free `src/types.ts`.
 *  3. `src/adapters/` never transitively touches raw HTTP clients, rate limiters, filesystem, or SQLite:
 *     not in its own files and not in any module they reach (the random draw goes through `DrawPort`).
 *  4. `src/pipeline/verify/index.ts` transitively shares ZERO modules with `src/adapters/`, `src/core/`,
 *     `src/http/`, or `src/providers/`; offline stages reach no HTTP client, socket, or subprocess.
 *  5. Every ecosystem plug-in follows the uniform 5-file layout (`helpers.ts`, `endpoints.ts`, `signals.ts`,
 *     `sample.ts`, `index.ts`).
 *  6. Every registered endpoint schema compiles cleanly under AJV JSON Schema Draft 2020-12.
 *  7. Every host an endpoint talks to has a pacing policy declared by its plug-in or provider.
 */

import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, test } from "bun:test";
import { dirname, join, resolve } from "node:path";
import { allPlugins } from "../src/adapters/index.ts";
import { exportEndpointSchemas } from "../src/core/endpoint.ts";
import { hostPolicies } from "../src/pipeline/shared/hosts.ts";
import { ECOSYSTEMS } from "../src/types.ts";

const ROOT = join(import.meta.dir, "..");

async function listTsFiles(relDir: string): Promise<string[]> {
  const out: string[] = [];
  for await (const f of new Bun.Glob("**/*.ts").scan(join(ROOT, relDir))) {
    out.push(join(ROOT, relDir, f));
  }
  return out.sort();
}

/**
 * Source with comments removed and string / regex literals kept, so `"https://..."` in a string
 * is not mistaken for a `//` comment (which would hide the rest of that line from the checks).
 */
function stripComments(source: string): string {
  let out = "";
  let i = 0;
  let lastSignificant = "";
  const regexMayStart = (c: string) => c === "" || "(,=:[!&|?{};+-*%<>~^".includes(c);
  while (i < source.length) {
    const c = source[i]!;
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
    } else if (c === '"' || c === "'" || c === "`" || (c === "/" && regexMayStart(lastSignificant))) {
      let j = i + 1;
      let inClass = false;
      while (j < source.length) {
        const d = source[j]!;
        if (d === "\\") j++;
        else if (c === "/" && d === "[") inClass = true;
        else if (c === "/" && d === "]") inClass = false;
        else if (d === c && !inClass) break;
        else if (c !== "`" && d === "\n") break;
        j++;
      }
      out += source.slice(i, j + 1);
      i = j + 1;
      lastSignificant = c === "/" ? "x" : c;
    } else {
      out += c;
      if (!/\s/.test(c)) lastSignificant = c;
      i++;
    }
  }
  return out;
}

/** Walks static ES imports transitively starting from `entryAbsPath`. */
async function transitiveStaticImports(entryAbsPath: string): Promise<Set<string>> {
  const visited = new Set<string>();
  const queue = [resolve(entryAbsPath)];
  // `[^;"']` keeps one statement's match from running on into the next one, so side-effect
  // imports (`import "./x.ts";`) are seen too.
  const staticRe = /(?:import|export)\s+(?:type\s+)?(?:[^;"']*?\s+from\s+)?["'](\.[^"']+)["']/g;
  // A dynamic `import("./x.ts")` is followed too: it still loads the module at run time.
  const dynamicRe = /import\(\s*["'](\.[^"']+)["']\s*\)/g;

  while (queue.length > 0) {
    const cur = queue.pop()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const code = stripComments(await Bun.file(cur).text());
    for (const m of [...code.matchAll(staticRe), ...code.matchAll(dynamicRe)]) {
      const target = resolve(dirname(cur), m[1]!);
      if (!visited.has(target)) queue.push(target);
    }
  }
  visited.delete(resolve(entryAbsPath));
  return visited;
}

describe("4-layer architecture boundaries", () => {
  test("src/core/ contains zero ecosystem-specific code", async () => {
    const coreFiles = await listTsFiles("src/core");
    expect(coreFiles.length).toBeGreaterThanOrEqual(5);
    const forbidden = /\b(pypi|npm|crates|rubygems|golang|maven|packagist|pep440|composer)\b/i;
    for (const f of coreFiles) {
      const codeOnly = stripComments(await Bun.file(f).text());
      expect([f, forbidden.exec(codeOnly)?.[0] ?? null]).toEqual([f, null]);
    }
  });

  test("src/ never imports src-unverified/", async () => {
    const files = await listTsFiles("src");
    expect(files.length).toBeGreaterThan(20);
    for (const f of files) {
      const text = await Bun.file(f).text();
      expect([f, /(?:from|import)\s*\(?\s*["'][^"']*src-unverified\//.test(text)]).toEqual([f, false]);
    }
  });

  test("src-unverified/ reads flat files only: its sole src/ import is src/types.ts", async () => {
    const entries = await listTsFiles("src-unverified");
    expect(entries.length).toBeGreaterThanOrEqual(2);
    for (const f of entries) {
      const deps = [...(await transitiveStaticImports(f))].filter((d) => d.includes("/src/"));
      expect([f, deps]).toEqual([f, deps.length ? [join(ROOT, "src/types.ts")] : []]);
    }
  });

  test("registry plug-ins in src/adapters/ never transitively perform HTTP, cache, or filesystem I/O", async () => {
    const files = await listTsFiles("src/adapters");
    expect(files).toHaveLength(2 + ECOSYSTEMS.length * 5);
    const io =
      /(?:from\s+|import\s*\(\s*)["'](?:node:fs|fs|node:fs\/promises|fs\/promises|node:https?|node:net|node:tls|node:child_process|ky|p-queue|@google-cloud\/bigquery|google-auth-library|bun:sqlite|drizzle-orm)["']/;
    const ioCall = /\bfetch\s*\(|\bBun\.(?:file|write|spawn|connect)\b/;
    for (const f of files) {
      const reached = [f, ...(await transitiveStaticImports(f))];
      expect([f, reached.filter((d) => d.includes("/src/http/") || d.includes("/src/pipeline/"))]).toEqual([f, []]);
      // One plug-in never reaches into another's folder (shared code lives in src/core/).
      const own = f.match(/\/src\/adapters\/([^/]+)\//)?.[1];
      if (own) {
        const foreign = reached.filter((d) => /\/src\/adapters\/[^/]+\//.test(d) && !d.includes(`/src/adapters/${own}/`));
        expect([f, foreign]).toEqual([f, []]);
      }
      for (const d of reached) {
        const code = stripComments(await Bun.file(d).text());
        expect([f, d, io.test(code), ioCall.test(code)]).toEqual([f, d, false, false]);
      }
    }
  });

  test("offline stages (extract, aggregate, verify) never load the HTTP client, ky, BigQuery, or a socket", async () => {
    const live =
      /(?:from\s+|import\s*\(\s*)["'](?:ky|@google-cloud\/bigquery|google-auth-library|node:https?|node:net|node:tls|node:child_process)["']|\bfetch\s*\(|\bBun\.(?:spawn|connect)\b/;
    for (const entry of ["extract", "aggregate", "verify"]) {
      // Every file of the stage, not only what index.ts reaches today. The live `--depsdev`
      // oracle is the one exception: the CLI builds it and passes it in (`ExternalOracle`).
      const files = (await listTsFiles(join("src/pipeline", entry))).filter((f) => !f.endsWith("/verify/depsdev-oracle.ts"));
      for (const f of files) {
        const reached = [f, ...(await transitiveStaticImports(f))];
        const liveModules = reached.filter((d) => d.endsWith("/src/http/client.ts") || d.endsWith("/depsdev-bigquery.ts"));
        expect([f, liveModules]).toEqual([f, []]);
        for (const d of reached) {
          expect([f, d, live.test(stripComments(await Bun.file(d).text()))]).toEqual([f, d, false]);
        }
      }
    }
  });

  test("src/types.ts and src/data-dir.ts import nothing from src/; src/core/ imports only itself and src/types.ts", async () => {
    expect([...(await transitiveStaticImports(join(ROOT, "src/types.ts")))]).toEqual([]);
    expect([...(await transitiveStaticImports(join(ROOT, "src/data-dir.ts")))]).toEqual([]);
    for (const f of await listTsFiles("src/core")) {
      const outside = [...(await transitiveStaticImports(f))].filter(
        (d) => !d.includes("/src/core/") && d !== join(ROOT, "src/types.ts"),
      );
      expect([f, outside]).toEqual([f, []]);
    }
  });

  test("pipeline steps import nothing from sibling steps (shared code lives in shared/)", async () => {
    const steps = ["rank", "fetch", "extract", "aggregate", "verify"];
    for (const step of steps) {
      for (const f of await listTsFiles(join("src/pipeline", step))) {
        const reached = [...(await transitiveStaticImports(f))];
        const sibling = reached.filter((d) => steps.some((s) => s !== step && d.includes(`/src/pipeline/${s}/`)));
        expect([f, sibling]).toEqual([f, []]);
      }
    }
  });

  test("ecosystems are named only in adapters, providers, and verify/ (never in other steps or src-unverified/)", async () => {
    const name = /["'`](pypi|npm|crates|rubygems|go|maven|packagist)["'`]/;
    const files = [...(await listTsFiles("src/pipeline")), ...(await listTsFiles("src-unverified"))].filter(
      (f) => !f.includes("/src/pipeline/verify/"),
    );
    for (const f of files) {
      expect([f, name.exec(stripComments(await Bun.file(f).text()))?.[0] ?? null]).toEqual([f, null]);
    }
  });

  test("verify/index.ts transitively shares zero static imports with src/adapters/, src/core/, src/http/, or src/providers/", async () => {
    const deps = [...(await transitiveStaticImports(join(ROOT, "src/pipeline/verify/index.ts")))];
    expect(deps.filter((d) => d.includes("/src/adapters/"))).toEqual([]);
    expect(deps.filter((d) => d.includes("/src/core/"))).toEqual([]);
    // Not even the cache module: the verifier checks the digests that module wrote.
    expect(deps.filter((d) => d.includes("/src/http/"))).toEqual([]);
    expect(deps.filter((d) => d.includes("/src/providers/"))).toEqual([]);
  });

  test("each pipeline step is a folder with index.ts; shared/ (but hosts.ts) never reaches src/core/ or src/adapters/", async () => {
    for (const step of ["rank", "fetch", "extract", "aggregate", "verify"]) {
      expect([step, await Bun.file(join(ROOT, "src/pipeline", step, "index.ts")).exists()]).toEqual([step, true]);
    }
    expect((await listTsFiles("src/pipeline")).filter((f) => dirname(f) === join(ROOT, "src/pipeline"))).toEqual([]);
    for (const f of await listTsFiles("src/pipeline/shared")) {
      if (f.endsWith("/hosts.ts")) continue;
      const deps = [...(await transitiveStaticImports(f))].filter((d) => /\/src\/(core|adapters)\//.test(d));
      expect([f, deps]).toEqual([f, []]);
    }
  });

  test("every ecosystem plug-in follows the uniform 5-file layout (helpers.ts, endpoints.ts, signals.ts, sample.ts, index.ts)", async () => {
    for (const eco of ECOSYSTEMS) {
      for (const file of ["helpers.ts", "endpoints.ts", "signals.ts", "sample.ts", "index.ts"]) {
        expect(await Bun.file(join(ROOT, "src/adapters", eco, file)).exists()).toBe(true);
      }
    }
    // Each plug-in's random-draw source is its own, and every plug-in has one.
    expect(allPlugins().map((p) => [p.id, p.draw.ecosystem])).toEqual(ECOSYSTEMS.map((e) => [e, e]));
  });
});

describe("host pacing", () => {
  test("every host the code reads has a declared policy, and crates.io stays at 1 req/s", async () => {
    const policies = hostPolicies();
    const schemas = exportEndpointSchemas() as Record<string, { kind: string; urlTemplate?: string }>;
    const hosts = new Set<string>();
    // Real registries are all https; test files register `http://localhost` endpoints in the same registry.
    for (const entry of Object.values(schemas)) {
      const host = entry.kind === "http" ? /^https:\/\/([^/{?]+)/.exec(entry.urlTemplate ?? "")?.[1] : undefined;
      if (host) hosts.add(host);
    }
    expect(hosts.size).toBeGreaterThanOrEqual(10);
    expect([...hosts].filter((h) => !policies[h])).toEqual([]);
    // Hosts read outside endpoint schemas (dumps, indexes, bucket listings) need a policy too.
    for (const f of [...(await listTsFiles("src/adapters")), ...(await listTsFiles("src/providers"))]) {
      for (const m of stripComments(await Bun.file(f).text()).matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]+)/g)) {
        expect([f, m[1], Boolean(policies[m[1]!])]).toEqual([f, m[1], true]);
      }
    }
    expect(policies["crates.io"]).toEqual({ rps: 1, concurrency: 1 });
    expect(policies["static.crates.io"]).toEqual({ rps: 1, concurrency: 1 });
  });
});

describe("endpoints.schema.json contract registry", () => {
  test("exports valid Draft 2020-12 JSON Schemas for all 7 ecosystems and external providers", () => {
    const schemas = exportEndpointSchemas() as Record<
      string,
      {
        kind: "http" | "bigquery";
        source: string;
        jsonSchema?: Record<string, unknown>;
        rowJsonSchema?: Record<string, unknown>;
        decoders?: Record<string, { jsonSchema: Record<string, unknown> }>;
      }
    >;
    const ids = Object.keys(schemas);
    expect(ids.length).toBeGreaterThanOrEqual(25);

    for (const eco of ECOSYSTEMS) {
      expect(ids.some((id) => id.startsWith(`${eco}.`))).toBe(true);
    }
    expect(ids).toContain("ecosystems_ms.packages");
    expect(ids).toContain("depsdev.version");
    expect(ids).toContain("depsdev.bigquery.seeded_names");
    expect(ids).toContain("depsdev.bigquery.registry_attestations");

    const ajv = new Ajv2020({ strict: false });
    addFormats(ajv);
    for (const [id, entry] of Object.entries(schemas)) {
      if (entry.kind === "http") {
        expect(() => ajv.compile(entry.jsonSchema!)).not.toThrow();
        for (const [decName, dec] of Object.entries(entry.decoders ?? {})) {
          expect(() => ajv.compile(dec.jsonSchema)).not.toThrow();
        }
      } else {
        expect(() => ajv.compile(entry.rowJsonSchema!)).not.toThrow();
      }
    }
  });
});
