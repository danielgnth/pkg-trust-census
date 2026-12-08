# Methodology

Specification of how the empirical dataset is sampled, extracted, traced, aggregated, and verified. Every rule below corresponds directly to code in `src/` and is checked offline by `src/pipeline/verify/`.

## 1. Samples

Each snapshot (`data/snapshots/<id>.json`, pinned to an explicit UTC instant `asOf`) measures up to two primary sample layers across seven ecosystems (**PyPI**, **npm**, **crates.io**, **RubyGems**, **Go**, **Maven Central**, **Packagist**), plus an optional whole-registry external reference from `deps.dev`:

| Layer | Question | Size (full run) | Measured by |
|---|---|---|---|
| **Top** (`top`) | What do the most-depended-on / most-downloaded packages do? | 500 per registry | `RegistryPlugin` over cached registry responses |
| **Random** (`random`) | What does a uniform random active package do? | 1,000 per registry | `RegistryPlugin` over cached registry responses |
| **Whole registry** (optional) | How common are Sigstore attestations across all indexed packages? | Full registry | `deps.dev` BigQuery (`registry.md`, never mixed into main matrix) |

Packages drawn into both `top` and `random` are fetched and extracted once (`packages.jsonl` `layers: ["top", "random"]`) and counted in both layer aggregates.

### Top Sample (`rank --layer top`)

| Ecosystem | Ranking endpoint(s) | Frame | Window |
|---|---|---|---|
| PyPI | `pypi.top_ranking` (`hugovk/top-pypi-packages`) | `downloads` | 30 days |
| npm | `ecosystems_ms.packages` seed (`1.2 × N`), re-counted via `npm.downloads_bulk` / `npm.downloads_scoped` | `downloads` | last month |
| crates.io | `crates.top_ranking` (`/api/v1/crates?sort=recent-downloads`) | `downloads` | 90 days |
| RubyGems | `ecosystems_ms.packages` (`rubygems.org`, `sort=downloads`) | `downloads` | all time |
| Go | `ecosystems_ms.packages` (`proxy.golang.org`, `sort=dependent_packages_count`) | `dependents` | current |
| Maven Central | `ecosystems_ms.packages` (`repo1.maven.org`, `sort=dependent_packages_count`) | `dependents` | current |
| Packagist | `packagist.popular` (`/explore/popular.json`) | `downloads` | Packagist popularity order |

Go and Maven Central publish no download counts, so they are ranked by dependent package count (`rankFrame: "dependents"`).

### Seeded Random Sample of Active Packages (`rank --layer random`)

A package is **active** if the registry serves at least one release published in the **36 months** prior to `asOf` (`activityWindowStart(asOf)`).

For each registry, the complete package name universe is deduplicated, sorted in codepoint order, and shuffled deterministically with `pure-rand` `xoroshiro128plus` seeded from SHA-256 of the seed string (`src/core/draw.ts`). For npm and Maven Central (12.6M and 650k names in `deps.dev`), BigQuery orders names deterministically by `FARM_FINGERPRINT(CONCAT(seed, ':', Name))` (`depsdev.bigquery.seeded_names`). Candidate names are walked in order and checked against first-party registry metadata until `N` active packages are accepted. Every checked and rejected name—with its exact rejection reason and bulk-file SHA-256—is logged in `data/rankings/<eco>_<snapshot>_random.json` and exported to `data/out/<snapshot>/random/draw.json`:

- **Unindexed RubyGems gems**: Gems in the PostgreSQL dump with zero `versions.indexed = t` rows answer HTTP 404 on the API and are rejected as `notPackage` (`missing: true`).
- **npm security holding packages**: Packages whose only remaining versions match `^0\.0\.1-security(\.\d+)?$` were taken down by npm and replaced with npm's holding stub; they are rejected as `notPackage`.
- **Go module index timestamps**: `index.golang.org` `Timestamp` records when the proxy cached a version, not when it was tagged. Modules with only pseudo-versions in the window are rejected offline; tagged candidates are verified against `proxy.golang.org` `.info` `Time`, treating Go's zero timestamp (`0001-01-01T00:00:00Z`) as undated (`null`).

## 2. Kept Versions: Latest & Quarterly Anchors

Each snapshot records its start instant `asOf` and collection completion instant `finishedAt` in `data/snapshots/<id>.json` (never wall-clock `Date.now()`). Quarter boundaries and random-draw activity cutoffs are pinned strictly to `asOf`; because polite rate-limited scraping across seven registries spans `[asOf, finishedAt]`, each package's `latest` release reflects the registry's current release when that package was fetched (`publishedAt <= finishedAt`). Per package, `selectKeptVersions` (`src/core/versions.ts`) retains:

1. **Latest release** (`isLatest: true`): The registry's designated current release at fetch time (`info.version` on PyPI, `dist-tags.latest` on npm, `crate.default_version` on crates.io, `version` on RubyGems, `@latest` on Go with fallback to highest stable `@v/list` tag on 404, newest `Last-Modified` stable candidate on Maven Central across deploy-listing / metadata / version order, and newest stable tag on Packagist with fallback to `default-branch`). `HTTP HEAD` probes (`maven.pom_head`, `.asc`, `.build.slsa`) are stored in the cache as synthesized JSON header maps (`{"last-modified", "content-length", "etag"}`) keyed `"HEAD https://..."`.
2. **Quarterly anchors** (`quarterAnchors: ["2024Q1", ...]"`): For every completed quarter from `2024Q1` (closing `2024-04-01T00:00:00Z`) up to `asOf`, the newest non-prerelease, non-yanked release published at or before the quarter close. Because yanked/unpublished versions are read from present-day metadata, historical quarters describe surviving releases. For Go and Maven Central (where each version's timestamp requires an HTTP request), anchors are located by binary search (`binarySearchAnchors` in `src/core/combinators.ts`) over the ordered stable version list (SemVer order on Go; directory-listing deploy order on Maven).

## 3. Signals, Availability, and Detection Rules

Every `SignalPoint` has `value: "true" | "false" | "unknown"` and `availability: "observable" | "inferred" | "no_mechanism" | "not_applicable"`:

- `observable`: Both presence (`"true"`) and absence (`"false"`) are directly exposed by the registry.
- `inferred`: Positive evidence proves `"true"`, while absence of evidence yields `"unknown"` (reported shares `true / n` are conservative lower bounds marked `≥`).
- `no_mechanism`: The ecosystem has no such mechanism (`value: "false"`, excluded from percentage comparisons as `nan`).
- `not_applicable`: Upload-credential concepts on VCS-tag registries (`go`, `packagist`) or registry-specific flags (`rubygems_mfa_required` outside RubyGems).

### Per-Release Signals (`scope: "release"`)

1. **`trusted_publishing`** (`identity_publish` in `paper/*.csv`):
   - **npm** (`observable`): `versions[v]._npmUser.trustedPublisher` non-null.
   - **crates.io** (`observable`): `versions[i].trustpub_data` non-null.
   - **PyPI** (`inferred`): `files[i].provenance` non-null on any file of the release (`"true"`), else `"unknown"` (Trusted Publishing without attestations is not exposed in JSON APIs).
   - **RubyGems** (`inferred`): Version HTML page `"Pushed by"` section shows GitHub Actions trusted publisher (`"true"`), links `/profiles/*` user API key (`"false"`), or is absent on pre-tracking versions (`"unknown"`); a Sigstore bundle in `/api/v1/attestations/` also proves `"true"`.
   - **Maven Central**: `no_mechanism`; **Go**, **Packagist**: `not_applicable`.
2. **`signed`** (`signed_claim` in `paper/*.csv`) & **`source_named`** (the signed-claim ladder `none < signed < source_named`):
   - **PyPI** (`observable`): `signed = "true"` when any file has PEP 740 `provenance`; `source_named = "true"` when the first attested file's `pypi.provenance` Fulcio X.509 certificate (`1.3.6.1.4.1.57264.1.12` & `.13`) names both `repository` and `commit` (Google Cloud publishers omit repository and land at `signed`).
   - **npm** (`observable`): `signed = "true"` when `versions[v].dist.attestations` is present; `source_named = "true"` when the DSSE SLSA statement in `npm.attestations` names `repository` and `commit`.
   - **RubyGems** (`inferred`): `signed = "true"` when `/api/v1/attestations/{gem}-{v}.json` is non-empty, else `"unknown"` (legacy `gem cert` X.509 signatures are not indexed); `source_named = "true"` when the bundle's Fulcio certificate names `repository` and `commit`.
   - **Maven Central** (`observable`): `signed = "true"` (mandatory) when `HEAD .pom.asc`, `GET .pom.sigstore.json`, conditional `HEAD .jar.asc`, or `HEAD .jar.build.slsa` returns HTTP 200; `source_named = "true"` when `.pom.sigstore.json` carries a Fulcio certificate naming `repository` and `commit`.
   - **crates.io**, **Go**, **Packagist**: `no_mechanism`.
3. **`registry_integrity`**:
   - **npm** (`observable`, mandatory): `versions[v].dist.signatures[0]` present.
   - **Go** (`observable`, mandatory): `sum.golang.org/lookup/{module}@{version}` returns HTTP 200.
4. **`rubygems_mfa_required`**:
   - **RubyGems** (`observable`): `versions[i].metadata.rubygems_mfa_required === "true"`.

### Per-Package Signals (`scope: "package"`)

1. **`token_lockout`**: `crates.io` `crate.trustpub_only` (`"true"`, `"false"`, or `"unknown"` when absent; `not_exposed` on npm where the "disallow tokens" setting is write-only; `no_mechanism` / `not_applicable` elsewhere).
2. **`trust_downgrade`**: Compares the latest release's trust level against all earlier non-yanked releases published up to `asOf` (excluding pre-releases when `latest` is stable) on the ladder `none < signed < source_named < trusted_publisher < trusted_publisher_source < staged_publish` (`evaluateTrustHistory` in `src/core/stats.ts`). On npm this follows pnpm's `trustPolicy: no-downgrade` verbatim (requiring provenance alongside `trustedPublisher`); on PyPI and RubyGems (since `2024-11-14`) release history is evaluated over cryptographic attestations (on PyPI, a release with PEP 740 provenance is at least `trusted_publisher`, since PyPI accepts attestations only from Trusted Publishers, and `trusted_publisher_source` when its certificate names repository and commit); on crates.io over `trustpub_data`; and on Maven Central as a lower bound over stored anchor releases (`scope: "stored releases"`). Traces record the minimal witness pair (`latest` plus the strongest prior release).
3. **`inactive_36m`**: `"true"` if the newest timestamp across kept releases predates `asOf - 36 months` (`evaluateInactivity` in `src/core/stats.ts`, tracing to that newest kept release). Note that a small number of random-sample packages (~0.1–0.4%) can have `inactive_36m = "true"` when their only release in the 36-month draw window was a pre-release or yanked build while their kept stable releases are older.

### Post-Launch Eligible-Release Denominators

Each `RegistryPlugin` declares `launches` (`src/adapters/<eco>/index.ts`) recording the GA launch date of each mechanism in that ecosystem. `eligible.csv` filters the scraped `SignalPoint`s to packages whose latest release was published on or after that launch date (`eligible`) alongside the full sample (`all`).

## 4. Provenance Ontology & Independent Verification

Every `SignalPoint` in `signals.jsonl.gz` records:
- **Where-provenance**: `FieldTrace[]` with `{ endpointId, cacheKey, httpStatus, sha256, field, value }`, including decoded cryptographic sub-fields (`#fulcio.repository`, `#fulcio.commit`, `#fulcio.workflow`, `#slsa.*`) and HTTP status probes (`$httpStatus`).
- **Why-provenance**: The witness set of endpoint fields consulted (including 404 probes such as Maven `.pom.sigstore.json` that ruled out an alternative, and minimal witness pairs for `trust_downgrade` / `inactive_36m`).
- **How-provenance**: `ruleId` (`<ecosystem>.<signal>`) and structured `details`.

`bun run cli verify` (`src/pipeline/verify/index.ts`) transitively shares **zero** static modules with `src/adapters/`, `src/core/`, `src/http/`, or `src/providers/` (enforced by `test/architecture.test.ts`) and independently verifies:
1. Gunzipped payload SHA-256 matches `manifest.jsonl` and every referencing `FieldTrace.sha256`, and every trace's manifest entry matches the signal's `(ecosystem, package)` and version coordinate: the version key (npm, Packagist), the per-release URL (Maven, PyPI provenance, npm attestations, RubyGems attestations and version pages, Go sumdb), or the listed record's version (crates.io and RubyGems version lists).
2. Every HTTP 200 response conforms to `endpoints.schema.json` using `Ajv2020` (JSON Schema Draft 2020-12), projected via independent `linkedom` DOM parsers for XML/HTML and an independent structural RFC 5280 ASN.1 DER tree walker for Fulcio X.509 certificates.
3. Every `FieldTrace.field` resolves in the raw response to `FieldTrace.value`; each rule's trace cites the endpoint and field that rule reads; and re-evaluating `s.ruleId` over `s.traces` reproduces `SignalPoint.value`.
4. Temporal anchor cutoffs (`publishedAt <= quarterClose <= asOf`, `isLatest <= finishedAt`), ladder monotonicity (`source_named = "true" ⇒ signed = "true"`), and absence of `0.0.1-security` placeholders. One signal per `(package, scope, version, signal)`; signals only for measured packages; every measured package has each release signal on its latest release plus `inactive_36m` and `token_lockout`.
5. Re-summation of `aggregate.json` from `packages.jsonl` + `signals.jsonl.gz`: every ecosystem accounted for (`ecosystems`, `overlap`, `coverage`, one `matrix` cell per ecosystem and release signal); every `coverage` field; the exact row set of `series`, `claims`, `claimSeries`, `claimSplit`, `trustDowngrades`, `eligible` (against the plug-ins' launches), `activity`, and `tokenLockout` (none missing, extra, or repeated) and their counts, `trustDowngrades` scope, latest levels and transitions, and `activity.since`; and every share (`pct`, `pctKnown`, Wilson `lo` / `hi`, all `null` without a mechanism) recomputed from those counts. `paper/adoption.csv` must exist and is re-checked cell by cell (share, interval, `n`, lower-bound flag, both layers). The other `paper/*.csv` tables are renderings of the verified `aggregate.json` and are not re-parsed.
6. Optional `--depsdev` oracle comparison against `api.deps.dev/v3`.

`trust_downgrade`'s value is re-derived from its `details` (`priorLevel` vs `latestLevel`), its traces are checked field by field, its `historyScope` must be the plug-in's, a prior version must be named exactly when there is prior evidence, and its latest level must agree with the latest release's own verified `signed`, `source_named`, and `trusted_publishing` signals.

Known limit: the prior level is not re-derived per ecosystem from its traces, so a consistent edit of `priorLevel` and `value` together is not detected.

## 5. Statistics

All proportions `k / n` are reported alongside two-sided 95% Wilson score intervals (`wilson` in `src/core/stats.ts`, `z = 1.959964`). `unknown` observations remain in the denominator `n` for `pct` (`k / n`) so inferred shares are conservative lower bounds, while `pctKnown` (`t / (t + f)`) is recorded alongside in `aggregate.json` and `matrix.csv`.
