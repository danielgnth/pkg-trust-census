# pkg-trust-census

Auditable empirical census of trust-signal adoption across seven package registries (**PyPI**, **npm**, **crates.io**, **RubyGems**, **Go**, **Maven Central**, **Packagist**) for a research paper. Built on Bun + TypeScript with flat checksummed files (no database).

Read [docs/methodology.md](docs/methodology.md) before changing measurement rules, and [docs/development.md](docs/development.md) for layout and CLI stages.

```sh
bun run typecheck
bun test                                      # must pass before any commit
bun run cli verify --snapshot 20261025-1832Z  # independent SHA-256 + AJV schema + trace verification
bun run report --snapshot 20261025-1832Z      # Markdown summaries (outside verification scope)
```

## Core Invariants

1. **Scraped signals only — zero survey tables.** Every `SignalPoint` must come from scraped registry responses (with optional whole-registry `deps.dev` BigQuery counts kept separate in `registry.md` when present, and mechanism GA cutoff dates in `RegistryPlugin.launches` used solely to filter scraped signals in `eligible.csv`). Do not add curated policy/literature tables, OSV advisory scrapers, or SBOM generators.
2. **End-to-end field traceability (`FieldTrace`).** Every `observable` or `inferred` `SignalPoint` must carry non-empty `traces` naming `{ endpointId, cacheKey, httpStatus, sha256, field, value }`. Always read response fields through `ValidatedResponse.field(...)`, `.decoded(...)`, or `.statusTrace()` in `src/adapters/<eco>/signals.ts` so traces cannot drift from extracted values.
3. **4-Layer boundaries (enforced transitively by `test/architecture.test.ts`):**
   - `src/core/` is **100% ecosystem-agnostic** (zero registry-specific parsers, version predicates, or metadata tables).
   - `src/adapters/<eco>/` contains `helpers.ts` (wire projectors, URL/version helpers), `endpoints.ts` (Zod schemas + `defineEndpoint`), `signals.ts` (pure signal rules), `sample.ts` (`rankTop` for the top layer and the `DrawSource` for the random layer), and `index.ts` (`RegistryPlugin` metadata + lifecycle). Adapters never transitively import `src/http/`, `src/pipeline/`, `ky`, `fetch`, or `node:fs`: the random draw reads lists, dumps, and metadata only through `DrawPort` (`src/core/draw.ts`), implemented in `src/pipeline/rank/draw-port.ts`.
   - `extract`, `aggregate`, and `verify` (without `--depsdev`) are **100% offline** and deterministic given `data/snapshots/<id>.json`, `data/rankings/`, and `data/cache/<id>/`.
   - `src/pipeline/<step>/` holds one folder per stage (`rank`, `fetch`, `extract`, `aggregate`, `verify`), each with an `index.ts` entry point and small single-purpose files; code two steps share lives in `src/pipeline/shared/` (paths, snapshot config, sample files, the `forEachSampledPackage` walk, and `writeOutputs` + `defineCsv` for every result file). Every CSV a step writes is declared in its own file under `<step>/outputs/`.
   - `src/pipeline/verify/index.ts` transitively shares **zero** static modules with `src/adapters/`, `src/core/`, `src/http/`, or `src/providers/` (the `--depsdev` oracle lives in `src/pipeline/verify/depsdev-oracle.ts` and is passed in). So `src/pipeline/shared/` files the verifier uses import nothing from those; the `data/` root comes from the dependency-free `src/data-dir.ts`.
   - `src-unverified/` (report + charts) is strictly outside verification scope: it reads only finished files under `data/` and imports nothing from `src/` except `src/types.ts`; `src/` must never import from it.
   - Pipeline stages and `src-unverified/` never name individual ecosystems: per-ecosystem facts live on the `RegistryPlugin` and reach presentation code through `aggregate.json` `ecosystems[]`.
4. **Three-state signals.** Never collapse `"unknown"` into `"false"`, and never report `"no_mechanism"`, `"not_applicable"`, or `"not_exposed"` as `0%` adoption (`pct`, `lo`, `hi`, and `pctKnown` are `null`).
5. **Polite traffic & seed determinism.** Declare host pacing next to the code that talks to the host (`RegistryPlugin.hosts`, covering endpoint, dump, and index hosts; `providers/*` `*_HOSTS`; e.g. `crates.io` at 1 req/s), build live clients with `hostPolicies()` (`src/pipeline/shared/hosts.ts`), identify with `USER_AGENT`, and preserve `xoroshiro128plus` (`src/core/draw.ts`) and `FARM_FINGERPRINT(seed:name)` (`src/providers/depsdev.ts`) so random-sample draws remain byte-identical for a given seed.
