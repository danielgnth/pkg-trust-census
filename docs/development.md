# Development Guide

How the codebase is structured, how to run each stage offline or live, and what files each stage reads and writes.

## Commands

```sh
bun install
bun run typecheck
bun test                                        # offline test suite (architecture, parsers, 7 plug-ins, e2e + tamper tests)

# Stage-by-stage CLI:
bun run cli status                              # per snapshot: asOf, layers drawn, sampled packages, cached responses
bun run cli rank      --n 500                   # rank top-N candidates (add --layer random --n 1000 for random draw)
                                                # without --n, an existing snapshot reuses its stored topN / randomN
                                                # rank and fetch stamp finishedAt only when they collected something new
bun run cli fetch     --snapshot <id>           # warm data/cache/<id>/ with polite per-host rate limiting
bun run cli extract   --snapshot <id>           # 100% offline extraction -> packages.jsonl, signals.jsonl.gz, endpoints.schema.json
bun run cli aggregate --snapshot <id>           # 100% offline reduction -> aggregate.json, paper/*.csv, matrix.csv
bun run cli verify    --snapshot <id>           # independent zero-shared-logic SHA-256 + AJV + trace + sum check
bun run cli verify    --snapshot <id> --depsdev # also cross-check latest releases against api.deps.dev/v3 (cached per day, never in the snapshot cache)
bun run cli registry  --snapshot <id>           # optional BigQuery whole-registry Sigstore counts -> registry.md

# Presentation (outside verification scope; reads only finished files, imports only src/types.ts):
bun run report        --snapshot <id>           # aggregate.json + random/draw.json (+ bigquery, manifest) -> paper.md, summary.md, layers.csv, requests.json, registry.md
bun run viz           --snapshot <id>           # reads ONLY aggregate.json -> data/out/<id>/charts/*.svg
bun run publish-cache --snapshot <id>           # pack data/cache/<id>/ + rankings and upload a GitHub Release (add --dry-run to pack locally)
python3 .github/scripts/stage-pages.py && zensical serve # preview the GitHub Pages site locally (.github/workflows/pages.yml)
```

## Directory Layout

| Path | Layer / Role |
|---|---|
| `src/types.ts` | Dependency-free core domain types (`SignalPoint`, `FieldTrace`, `SnapshotAggregate`, etc.) |
| `src/data-dir.ts` | Dependency-free `data/` root (`PKG_TRUST_DATA_DIR`) and cache-folder paths, shared by the cache, the steps, the verifier, and providers |
| `src/core/wire.ts` | Layer 2 open-standard decoders: Fulcio X.509 DER OIDs, base64 DSSE SLSA statements, in-toto predicates |
| `src/core/endpoint.ts` | Layer 2 `defineEndpoint`, `ValidatedResponse` (atomic value + `FieldTrace` reader), `EndpointPort`, JSON Schema Draft 2020-12 exporter |
| `src/core/combinators.ts` | Layer 2 `paginate`, `binarySearchAnchors`, and pure `SignalPoint` builders |
| `src/core/versions.ts` | Generic quarter boundary & anchor selection and SemVer RFC 2.0 helper |
| `src/core/draw.ts` | Random-draw kernel: seeded `xoroshiro128plus` shuffle, `drawActive` walk with resumable journal, and the `DrawSource` / `DrawPort` contracts every adapter's `sample.ts` implements against |
| `src/core/stats.ts` | 95% Wilson intervals, `evaluateTrustHistory`, `evaluateInactivity` |
| `src/http/` | Layer 1 `HttpClient` (Bun `fetch` via ky; no host table of its own), `HostLimiter`, gzipped `ResponseCache`, and `LiveCachingPort` / `OfflineReplayPort` / `FixturePort` |
| `src/providers/` | External provider contracts (`ecosystems-ms.ts`, `depsdev.ts` HTTP + BigQuery) |
| `src/adapters/<eco>/` | Layer 3 Microkernel plug-ins (`helpers.ts`, `endpoints.ts`, `signals.ts`, `sample.ts`, `index.ts`) for each of the 7 registries; `sample.ts` holds `rankTop` (top layer) and the `DrawSource` (random layer: name list, dump/index parsers, activity check) |
| `src/pipeline/shared/` | Code the steps share: `paths.ts` (the `data/` layout), `snapshot.ts` (snapshot config), `sample.ts` (ranking files and the merged sample), `iterate.ts` (`forEachSampledPackage`, the per-package walk of `fetch` and `extract`), `output.ts` + `csv.ts` (`writeOutputs` and `defineCsv`: how every result file is written), `files.ts` (JSON / JSONL readers), `util.ts`, and `hosts.ts` (collects every declared host policy). Imports nothing from `src/core/` or `src/adapters/` except `hosts.ts`, so the verifier can use it |
| `src/pipeline/rank/` | `index.ts` (`runRank`), `random.ts` (one ecosystem's draw), `draw-port.ts` (`LiveDrawPort`: downloads, dump files, BigQuery name lists behind `DrawPort`), `journal.ts` (resumable activity-check journal) |
| `src/pipeline/fetch/` | `index.ts` (`runFetch`; failures go to `fetch-errors.json`, read through `shared/fetch-errors.ts`) |
| `src/pipeline/extract/` | `index.ts` (`runExtract`), `records.ts` (`PackageRecord` rows and ordering), `outputs/` (`packages.csv`, `signals_latest.csv`) |
| `src/pipeline/aggregate/` | `index.ts` (`runAggregate`), `layer.ts` + `input.ts` + `sections/` (one file per part of a `LayerAggregate`: coverage, matrix + series, claims, downgrades, eligible, activity + token lockout), `meta.ts` (plug-in metadata for `aggregate.json`), `outputs/` (one file per CSV, listed in `outputs/index.ts`) |
| `src/pipeline/verify/` | `index.ts` (`runVerify`); per-signal checks `signals.ts`, `rules.ts`, `witness.ts`; cached-payload checks `payloads.ts`, `manifest.ts`, `schemas.ts`, `fields.ts`, `decoders.ts`, `wire.ts`; aggregate re-summation `aggregate.ts`, `layer.ts`, `sections.ts`, `shares.ts`, `paper.ts`; `errors.ts`, `types.ts`; and `depsdev-oracle.ts` (the optional `--depsdev` oracle, never imported by `index.ts`) |
| `src/cli.ts` | Minimal `node:util` `parseArgs` CLI (~340 LOC) |
| `src-unverified/` | `report/` (Markdown/CSV report, one file per output) and `charts/` (exploratory Observable Plot SVGs, one file per chart), plus `shared.ts` (**outside verification scope**; never imported by `src/`; imports only `src/types.ts`) |
| `test/` | Architectural boundary checks, M0 registry fixture locks, 7-adapter provenance tests, e2e & tamper tests |

## Flat-File Artifacts (`data/`)

| Path | Committed? | Description |
|---|---|---|
| `data/snapshots/<id>.json` | Yes | Snapshot metadata (`snapshotId`, `asOf` UTC instant, `seed`, `topN`, `randomN`, `ecosystems`) |
| `data/rankings/<eco>_<id>[_random].json` | Local / Release | Ranked candidate lists and full random-draw rejection logs |
| `data/cache/<id>/` | Git-ignored | Append-only `manifest.jsonl` + content-addressed `.json.gz` raw HTTP responses |
| `data/cache/depsdev-oracle-<YYYYMMDD>/` | Git-ignored | Live `api.deps.dev` responses for `verify --depsdev`, one cache per UTC day, kept apart from every snapshot's cache |
| `data/bigquery/<id>/attestations.json` | Yes | Stored `deps.dev` BigQuery aggregate rows, SQL, snapshot timestamp, and job ID |
| `data/out/<id>/endpoints.schema.json` | Yes | Exported JSON Schema (Draft 2020-12) for every HTTP and BigQuery endpoint |
| `data/out/<id>/packages.jsonl` / `.csv` | Yes | Per-package sample membership, latest version, kept-version count, `notPackage`, errors |
| `data/out/<id>/signals.jsonl.gz` | Yes | Complete stream of every `SignalPoint` and its `FieldTrace[]` across all kept versions |
| `data/out/<id>/signals_latest.csv` | Yes | Flat tabular view of latest-release and package signals with endpoint IDs, SHA-256s, and field paths |
| `data/out/<id>/aggregate.json` | Yes | Complete statistical aggregate (`ecosystems` plug-in metadata, `layers.top` / `layers.random`, `overlap`) |
| `data/out/<id>/matrix.csv`, `timeseries.csv` | Yes | Matrix-signal adoption of latest releases and of each quarter's anchors, both layers |
| `data/out/<id>/claims.csv`, `trust_downgrades.csv` | Yes | Per-release signed claims (level, repository, commit, workflow) and per-package trust downgrades |
| `data/out/<id>/random/draw.json` | Yes | Random-draw records (name list, files and SHA-256s, every rejection) from `data/rankings/` |
| `data/out/<id>/paper/*.csv` | Yes | LaTeX `pgfplots` tables (`adoption.csv`, `adoption_over_time_*.csv`, `claims.csv`, `downgrades.csv`, `eligible.csv`, `activity.csv`) |
| `data/out/<id>/paper.md`, `summary.md`, `layers.csv`, `requests.json` | Yes | `bun run report` (outside verification scope): Markdown tables per census dimension, sample coverage, top vs random shares, and the response cache per host |
| `data/out/<id>/verification.json` | Yes | Machine-checkable audit certificate emitted by `bun run cli verify` |

## Environment Variables (`.env`)

| Variable | Effect |
|---|---|
| `PKG_TRUST_CONTACT` | Contact email appended to `User-Agent` during live `rank`/`fetch` |
| `PKG_TRUST_UA` | Full custom `User-Agent` override |
| `PKG_TRUST_DATA_DIR` | Root data directory (default `data`) |
| `PKG_TRUST_GCP_PROJECT` | Google Cloud project ID for `deps.dev` BigQuery queries (`rank --layer random` on npm/Maven, `cli registry`) |
| `PKG_TRUST_BQ_MAX_GIB` | Per-query `maximumBytesBilled` cap in GiB (default `100`) |
| `PKG_TRUST_RATE_LIMIT_PATIENCE` | Minutes to wait on repeated HTTP 429s before recording an error and moving on (default `60`) |

## Adding an Ecosystem

Everything ecosystem-specific lives next to the code that needs it; the pipeline stages and `src-unverified/` iterate whatever ecosystems the data and plug-ins contain.

1. Add the id to `ECOSYSTEMS` in `src/types.ts` (the typecheck then lists every exhaustive `Record<EcosystemId, …>` that needs an entry).
2. Create `src/adapters/<eco>/{helpers,endpoints,signals,sample,index}.ts`. `sample.ts` exports `rankTop` and a `drawSource` (name list + activity check, reading only through `DrawPort`). `index.ts` exports a `RegistryPlugin` with `label`, `signalMeta`, `launches`, `trustHistory`, `hosts` (pacing for every host it reads, dumps and indexes included), `rankTop`, `draw`, and optionally `depsdev`. Register it in `src/adapters/index.ts`.
3. Add the `<eco>.<signal>` rule re-derivations to `src/pipeline/verify/rules.ts` (and any witness binding to `verify/witness.ts`, any non-JSON wire format to `verify/wire.ts`). This duplication is deliberate: the verifier shares no code with the adapters.

`rank`, `aggregate`, and `src-unverified/` need no changes; `test/architecture.test.ts` fails if an endpoint's host has no declared policy.
