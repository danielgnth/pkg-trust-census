# Registry & Endpoint Reference

Every external HTTP and BigQuery contract is declared with Zod in `src/adapters/<ecosystem>/endpoints.ts` (or `src/providers/*.ts`) and exported automatically to `data/out/<snapshot>/endpoints.schema.json` as JSON Schema Draft 2020-12.

## Endpoint Summary by Ecosystem

### 1. PyPI (`src/adapters/pypi/`)

| Endpoint ID | Method & URL Template | Wire Format | Signals / Fields Read |
|---|---|---|---|
| `pypi.top_ranking` | `GET https://raw.githubusercontent.com/hugovk/top-pypi-packages/main/top-pypi-packages.json` | `json` | `rows[].{project, download_count}` |
| `pypi.simple_index` | `GET https://pypi.org/simple/{package}/` (`Accept: application/vnd.pypi.simple.v1+json`) | `json` | `versions[]`, `files[i].{filename, upload-time, yanked, provenance}` |
| `pypi.project_json` | `GET https://pypi.org/pypi/{package}/json` | `json` | `info.version` (preferred latest version) |
| `pypi.provenance` | `GET https://pypi.org/integrity/{package}/{version}/{filename}/provenance` | `json` + `#fulcio`, `#intoto` | `attestation_bundles[0].publisher`, `attestations[0].verification_material.certificate#fulcio.{repository,commit,workflow}` |

### 2. npm (`src/adapters/npm/`)

| Endpoint ID | Method & URL Template | Wire Format | Signals / Fields Read |
|---|---|---|---|
| `npm.downloads_bulk` | `GET https://api.npmjs.org/downloads/point/last-month/{packages}` | `json` | `[pkg].downloads` (unscoped batches of 128) |
| `npm.downloads_scoped` | `GET https://api.npmjs.org/downloads/point/last-month/{package}` | `json` | `downloads` (scoped `@scope/pkg`) |
| `npm.packument` | `GET https://registry.npmjs.org/{package}` | `json` | `dist-tags.latest`, `time[v]`, `versions[v]._npmUser.{trustedPublisher,approver}`, `versions[v].dist.{signatures[0],attestations}` |
| `npm.attestations` | `GET https://registry.npmjs.org/-/npm/v1/attestations/{package}@{version}` | `json` + `#slsa` | `attestations[i].bundle.dsseEnvelope.payload#slsa.{repository,commit,workflow}` |

### 3. crates.io (`src/adapters/crates/`)

| Endpoint ID | Method & URL Template | Wire Format | Signals / Fields Read |
|---|---|---|---|
| `crates.top_ranking` | `GET https://crates.io/api/v1/crates{query}` | `json` | `crates[].{name, recent_downloads}`, `meta.next_page` |
| `crates.versions_page` | `GET https://crates.io/api/v1/crates/{crate}/versions{query}` | `json` | `versions[i].{num, created_at, yanked, trustpub_data}` |
| `crates.crate_info` | `GET https://crates.io/api/v1/crates/{crate}?include=default_version` | `json` | `crate.{default_version, trustpub_only}` |

### 4. RubyGems (`src/adapters/rubygems/`)

| Endpoint ID | Method & URL Template | Wire Format | Signals / Fields Read |
|---|---|---|---|
| `rubygems.versions` | `GET https://rubygems.org/api/v1/versions/{gem}.json` | `json` | `[i].{number, platform, created_at, prerelease, metadata.rubygems_mfa_required}` |
| `rubygems.gem_info` | `GET https://rubygems.org/api/v1/gems/{gem}.json` | `json` | `version` |
| `rubygems.attestations` | `GET https://rubygems.org/api/v1/attestations/{gem}-{version}{platform}.json` | `json` + `#fulcio` | `[i].verificationMaterial.certificate.rawBytes#fulcio.{repository,commit,workflow}` (or `x509CertificateChain.certificates[0].rawBytes` for bundles that carry a chain) |
| `rubygems.version_page` | `GET https://rubygems.org/gems/{gem}/versions/{version}{platform}` | `html` | Landmark-checked HTML projection `pushedBy` (`user` \| `trusted_publisher` \| `null`) |

### 5. Go (`src/adapters/go/`)

| Endpoint ID | Method & URL Template | Wire Format | Signals / Fields Read |
|---|---|---|---|
| `go.version_list` | `GET https://proxy.golang.org/{escapedModule}/@v/list` | `text` | `tags[]` (module path uppercase `C` encoded as `!c`) |
| `go.latest` | `GET https://proxy.golang.org/{escapedModule}/@latest` | `json` | `Version`, `Time` (`0001-01-01` treated as undated) |
| `go.version_info` | `GET https://proxy.golang.org/{escapedModule}/@v/{escapedVersion}.info` | `json` | `Version`, `Time` |
| `go.sumdb_lookup` | `GET https://sum.golang.org/lookup/{escapedModule}@{escapedVersion}` | `text` | `$httpStatus` (200 proves transparency-log inclusion), `treeRecord` |

### 6. Maven Central (`src/adapters/maven/`)

| Endpoint ID | Method & URL Template | Wire Format | Signals / Fields Read |
|---|---|---|---|
| `maven.metadata_xml` | `GET https://repo1.maven.org/maven2/{groupPath}/{artifact}/maven-metadata.xml` | `xml` | `release`, `versions[]` |
| `maven.dir_listing` | `GET https://repo1.maven.org/maven2/{groupPath}/{artifact}/` | `html` | `entries[version]` deploy timestamps (avoids version-sorted legacy metadata traps) |
| `maven.pom_head` | `HEAD .../{artifact}-{version}.pom` | `head-headers` | `last-modified` (cached as JSON header map under `HEAD https://...`) |
| `maven.pom_asc_head` | `HEAD .../{artifact}-{version}.pom.asc` | `head-headers` | `$httpStatus` |
| `maven.pom_sigstore` | `GET .../{artifact}-{version}.pom.sigstore.json` | `json` + `#fulcio` | `$httpStatus`, `verificationMaterial...#fulcio.{repository,commit,workflow}` |
| `maven.jar_asc_head` | `HEAD .../{artifact}-{version}.jar.asc` | `head-headers` | `$httpStatus` (probed conditionally only when neither POM signature is 200) |
| `maven.jar_slsa_head` | `HEAD .../{artifact}-{version}.jar.build.slsa` | `head-headers` | `$httpStatus` |

### 7. Packagist (`src/adapters/packagist/`)

| Endpoint ID | Method & URL Template | Wire Format | Signals / Fields Read |
|---|---|---|---|
| `packagist.popular` | `GET https://packagist.org/explore/popular.json?per_page=100` | `json` | `packages[].{name, downloads}`, `next` |
| `packagist.package` | `GET https://packagist.org/packages/{vendor}/{package}.json` | `json` | `package.versions[v].{time, default-branch}` |
| `packagist.p2` | `GET https://repo.packagist.org/p2/{vendor}/{package}.json` | `json` | `packages[pkg][].time` (activity check during random draw) |

### 8. Shared External Providers (`src/providers/`)

| Endpoint ID | Kind | Purpose |
|---|---|---|
| `ecosystems_ms.packages` | HTTP `json` | Top-sample candidate ranking for npm (seed), RubyGems, Go, and Maven Central |
| `depsdev.version` | HTTP `json` | External oracle check (`bun run cli verify --depsdev`) comparing `attestations[]` per release |
| `depsdev.bigquery.latest_snapshot` | BigQuery SQL | The newest deps.dev `SnapshotAt` at or before the snapshot's `asOf`, which every other deps.dev query is pinned to |
| `depsdev.bigquery.seeded_names` | BigQuery SQL | Deterministic `FARM_FINGERPRINT(seed:name)` name stream for npm and Maven random draws |
| `depsdev.bigquery.registry_attestations` | BigQuery SQL | Whole-registry quarterly & snapshot Sigstore counts (`bun run cli registry`) |
