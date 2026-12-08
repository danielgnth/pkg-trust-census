# pkg-trust-census

**Verifiable empirical census of trust-mechanism adoption across seven software package registries.**

**[Live results, charts & documentation](https://danielgnth.github.io/pkg-trust-census/)** · [Snapshot cache releases](https://github.com/danielgnth/pkg-trust-census/releases)

This pipeline measures how widely packages in seven ecosystems (**PyPI**, **npm**, **crates.io**, **RubyGems**, **Go**, **Maven Central**, and **Packagist**) adopt trusted publishing, artifact signing, signed source claims, token lockout, and related signals across the **top 500** most-used packages and a **seeded random sample of 1,000 active packages** per registry, backfilled quarterly to `2024Q1`.

Every signal point is inferred strictly from scraped public registry responses—never curated survey tables—and carries full field-level provenance (`endpointId`, `cacheKey`, `httpStatus`, uncompressed `sha256`, and exact JSON/header/certificate `field` path + observed `value`). An independent zero-shared-logic verifier (`bun run cli verify`) checks every SHA-256 digest, validates every HTTP 200 payload against `endpoints.schema.json` (JSON Schema Draft 2020-12), resolves every field trace against the raw cached response, and re-sums all paper aggregates.

## What It Measures

| Dimension | Signals & Granularity |
|---|---|
| **Ecosystems** | PyPI · npm · crates.io · RubyGems · Go · Maven Central · Packagist |
| **Release signals** | `trusted_publishing` · `signed` · `source_named` (with `repository`, `commit`, and `workflow` recorded separately) · `registry_integrity` · `rubygems_mfa_required` |
| **Package signals** | `token_lockout` (`crates.io` `trustpub_only`) · `trust_downgrade` (latest release below earlier trust evidence) · `inactive_36m` |
| **Samples** | Top 500 (`top`) and seeded random 1,000 active packages (`random`) per ecosystem, with 95% Wilson score intervals; optional whole-registry Sigstore attestation counts from `deps.dev` BigQuery |
| **Timeline** | Quarterly anchor releases (`2024Q1` through `Latest`) plus post-launch eligible-release denominators |

Each signal is three-valued (`"true" | "false" | "unknown"`) paired with an explicit `Availability` class (`observable`, `inferred`, `no_mechanism`, `not_applicable`) so *"0% adoption"* and *"the registry does not expose this mechanism"* are never conflated.

## Quick Start

Requires [Bun](https://bun.sh) v1.3+.

```sh
bun install
bun run typecheck
bun test                                        # fast offline unit, fixture, and tamper tests

# Offline replay & verification of an existing cached snapshot:
bun run cli extract   --snapshot 20261025-1832Z
bun run cli aggregate --snapshot 20261025-1832Z
bun run cli verify    --snapshot 20261025-1832Z

# Presentation, strictly outside verification scope (reads only data/out/<id>/aggregate.json etc.):
bun run report        --snapshot 20261025-1832Z   # paper.md, summary.md, layers.csv, requests.json
bun run viz           --snapshot 20261025-1832Z   # charts/*.svg (see src-unverified/README.md)
```

Results are written as human-readable flat files under `data/out/<snapshot>/` (`endpoints.schema.json`, `packages.jsonl`, `signals.jsonl.gz`, `signals_latest.csv`, `aggregate.json`, `paper.md`, `paper/*.csv`, and `verification.json`). No database is used.

## Architecture Overview

1. **Pipes-and-Filters Pipeline** (`src/pipeline/<step>/`): `rank` → `fetch` → `extract` (100% offline) → `aggregate` → `verify`, one folder per step; shared plumbing (paths, sample files, the per-package walk, result-file writers) in `src/pipeline/shared/`.
2. **Microkernel Plug-ins** (`src/adapters/<ecosystem>/`): Each registry is isolated in 5 small files (`helpers.ts`, `endpoints.ts`, `signals.ts`, `sample.ts`, `index.ts`) with zero raw HTTP, filesystem, or caching logic; `sample.ts` holds its top-layer ranking and random-draw source, which read through `EndpointPort` / `DrawPort`, leaving `src/core/` 100% ecosystem-agnostic. A plug-in also declares its display label, signal availability, launch dates, host pacing (`hosts`), and deps.dev mapping; the pipeline and presentation code read these instead of naming ecosystems.
3. **Hexagonal `EndpointPort`** (`src/core/endpoint.ts`, `src/http/client.ts`): Plug-ins read external data exclusively through `EndpointPort` (`LiveCachingPort` in `rank`/`fetch`, `OfflineReplayPort` in `extract`, `FixturePort` in tests). Reading any field via `ValidatedResponse.field(...)` or `.decoded(...)` extracts the value and builds its `FieldTrace` atomically.
4. **Independent Verification** (`src/pipeline/verify/`): Shares zero modules with `src/adapters/`; validates raw `.json.gz` cache entries with `ajv` (Draft 2020-12) and re-checks every field trace and aggregate cell.
5. **Presentation Boundary** (`src-unverified/`): Markdown reports and Observable Plot SVGs live outside `src/`, read only finished flat files (chiefly `aggregate.json`, which carries the per-ecosystem plug-in metadata), and import nothing from `src/` but `src/types.ts`. `src/` never imports either.

## Documentation

| Document | Contents |
|---|---|
| [Live site](https://danielgnth.github.io/pkg-trust-census/) | Rendered charts, census tables, run summary, and documentation (GitHub Pages) |
| [Methodology](docs/methodology.md) | Sampling frames, seeded random draw, version selection, signal definitions, detection rules, Wilson intervals |
| [Registry reference](docs/registries.md) | Exact endpoints, wire formats, and fields read per ecosystem |
| [Development](docs/development.md) | Directory layout, CLI commands, output file formats, verification checks, BigQuery setup |
| [Unverified presentation](src-unverified/README.md) | Non-verification scope of the report and charts in `src-unverified/` |

## License

[MIT](LICENSE)
