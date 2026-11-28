# Top and random samples — snapshot 20261025-1832Z

The top sample answers what the most-used packages do; the random sample, drawn uniformly from each registry's
*active* packages (a release in the 36 months before the snapshot), what a typical active package does. Both are
measured by the same pipeline, so their shares compare directly. Brackets are 95% Wilson intervals. With
7 registries × 3 signals × 2 samples, no per-cell significance test is made: where the intervals do not overlap,
the difference is larger than sampling error. `≥` marks an inferred share, a lower bound an interval cannot repair.

Full reports: [top sample](README.md) · [random sample](random/README.md).

![Top vs. random sample adoption](charts/layers.svg)

## Latest release, per signal

| Signal | Platform | Top | Random |
|---|---|---:|---:|
| Trusted publishing ⇄ | PyPI | ≥ 44% [40–49%] (n=500) | ≥ 22% [19–24%] (n=1000) |
| Trusted publishing | npm | 34% [30–38%] (n=500) | 11% [9–13%] (n=1000) |
| Trusted publishing | crates.io | 16% [13–19%] (n=500) | 7% [6–9%] (n=1000) |
| Trusted publishing | RubyGems | ≥ 22% [19–26%] (n=500) | ≥ 12% [10–14%] (n=1000) |
| Signed ⇄ | PyPI | 44% [40–49%] (n=500) | 22% [19–24%] (n=1000) |
| Signed | npm | 34% [30–38%] (n=500) | 13% [11–15%] (n=1000) |
| Signed | RubyGems | ≥ 16% [13–19%] (n=500) | ≥ 6% [4–7%] (n=1000) |
| Signed | Maven Central | 96% [94–98%] (n=500) | 99% [99–100%] (n=1000) |
| Source named | PyPI | 41% [37–45%] (n=500) | 22% [19–24%] (n=1000) |
| Source named | npm | 34% [30–38%] (n=500) | 13% [11–15%] (n=1000) |
| Source named | RubyGems | ≥ 16% [13–19%] (n=500) | ≥ 6% [4–7%] (n=1000) |
| Source named | Maven Central | 0% [0–1%] (n=500) | 0% [0–0%] (n=1000) |

⇄ marks a row read from the same mechanism as another row of the platform, so the two are one piece of evidence:

- **PyPI**: Trusted publishing and Signed are both read from a PEP 740 attestation on any file of the release (trusted publishing is inferred from it).

## Trust downgrades

Latest releases below the strongest level of a release published before them, on the ladder none < signed < source
named < trusted publisher with source named < staged publish (on npm, pnpm's `trustPolicy: no-downgrade`), ordered by
publish date, with pre-releases left out of a stable release's history. crates.io's unsigned trusted publishing is its
own level above none; on PyPI and RubyGems a downgrade means the attestation was lost; Maven's history is its stored
quarter anchors only (`≥`). Go and Packagist have one level and are left out. The packages are listed in
`trust_downgrades.csv` in each sample's folder.

| Platform | Top | Random |
|---|---:|---:|
| PyPI | 2% [1–4%] (n=500); 213 with earlier evidence | 1% [0–1%] (n=1000); 165 with earlier evidence |
| npm | 0% [0–1%] (n=500); 151 with earlier evidence | 1% [0–2%] (n=1000); 113 with earlier evidence |
| crates.io | 0% [0–1%] (n=500); 63 with earlier evidence | 0% [0–1%] (n=1000); 65 with earlier evidence |
| RubyGems | 1% [1–3%] (n=500); 66 with earlier evidence | 0% [0–1%] (n=1000); 40 with earlier evidence |
| Maven Central | 0% [0–1%] (n=500); 361 with earlier evidence | 0% [0–0%] (n=1000); 618 with earlier evidence |

## Overlap

A package drawn into both samples is measured once and counted in each.

| Platform | Top | Random | In both |
|---|---:|---:|---:|
| PyPI | 500 | 1000 | 2 |
| npm | 500 | 1000 | 0 |
| crates.io | 500 | 1000 | 2 |
| RubyGems | 500 | 1000 | 13 |
| Go | 500 | 1000 | 0 |
| Maven Central | 500 | 1000 | 0 |
| Packagist | 500 | 1000 | 3 |

## The draw

Names were shuffled with the seed and checked in order until the sample was full. The share of checked packages
that were active estimates how much of each registry is active; names that turned out to be no package (gone,
or not a valid name) are left out of it. The full record, every rejected name included, is
[random/draw.json](random/draw.json).

| Platform | Name list | Names listed | Checked | Not packages | Active | Active share | Seed |
|---|---|---:|---:|---:|---:|---:|---|
| PyPI | every project in the Simple API root (PEP 691 JSON) | 922931 | 1760 | 0 | 1000 | 57% [54–59%] | `20261025-1832Z` |
| npm | deps.dev BigQuery: every NPM package name in its snapshot of 2026-10-19, ordered by FARM_FINGERPRINT(seed:name) | 12565986 | 5769 | 3785 | 1000 | 50% [48–53%] | `20261025-1832Z` |
| crates.io | crates.io database dump: crates.csv, and versions.csv created_at | 361024 | 1312 | 0 | 1000 | 76% [74–78%] | `20261025-1832Z` |
| RubyGems | RubyGems.org weekly PostgreSQL dump: rubygems, and versions.created_at and indexed | 234690 | 6704 | 1078 | 1000 | 18% [17–19%] | `20261025-1832Z` |
| Go | index.golang.org over the activity window; release dates from proxy.golang.org .info | 2357088 | 4207 | 3 | 1000 | 24% [23–25%] | `20261025-1832Z` |
| Maven Central | deps.dev BigQuery: every MAVEN package name in its snapshot of 2026-10-19, ordered by FARM_FINGERPRINT(seed:name) | 925524 | 2008 | 63 | 1000 | 51% [49–54%] | `20261025-1832Z` |
| Packagist | packages/list.json: every package name | 470538 | 3057 | 0 | 1000 | 33% [31–34%] | `20261025-1832Z` |

Quarter anchors of the random sample describe *today's* active packages in the past, not the registry as it was
then: packages that stopped publishing before the window are not in the population. Spam packages are part of
the population and stay in the sample.

## Method and sources

- **Prior work**: Whole-registry studies also sample when a registry is too large to measure: Schorlemmer et al. took PyPI from BigQuery and Maven Central from an ecosyste.ms data dump, and measured a random tenth of Maven Central. [1](https://arxiv.org/html/2401.14635v2 "“We used ecosyste.ms’ data dump from 01 Mar 2024 to collect packages from Maven Central.” … “Due to download rates, we only measure a random sample of the filtered Maven Central packages (10% of the total population).” (accessed 2026-10-21)") [2](https://blog.ecosyste.ms/2023/08/24/open-data-releases.html "“Each release is a full SQL dump of the database of the service” (accessed 2026-10-21)")
- **PyPI**: Every project name is read from the root of the Simple API, whose order is undefined; the draw sorts the list before shuffling. A project is active if a release (dated by its earliest file) falls in the window. [1](https://peps.python.org/pep-0691/ "“`projects`: An array where each entry is a dictionary with a single key, `name`, which represents string of the project name.” … “neither PEP 503 nor this PEP requires any specific ordering nor that the ordering is consistent from one request to the next” (accessed 2026-10-21)")
- **npm**: npm's only list of every package is its replication feed, rebuilt in 2025, which pages through every change ever made, deleted packages included. The names come from deps.dev instead; whether a package is active is read from its packument, counting only versions still published. [1](https://github.blog/changelog/2025-02-26-changes-and-deprecation-notice-for-npm-replication-apis/ "“certain endpoints will be deprecated as of Thursday, May 29, 2025” (accessed 2026-10-21)") [2](https://docs.deps.dev/bigquery/v1/ "“The time at which this package version was published, as reported by the upstream source.” (accessed 2026-10-21)")
- **crates.io**: Names and release dates come from the daily database dump: `crates.csv`, and `created_at` in `versions.csv`. [1](https://github.com/rust-lang/crates.io/blob/main/crates/crates_io_database_dump/src/dump-db.toml "“This file configures what to include in public database dumps.” … “num = 'public' num_no_build = 'public'” (accessed 2026-10-21)")
- **RubyGems**: Names and release dates come from the weekly PostgreSQL dump taken before the snapshot: the `rubygems` table, and `created_at` in `versions`, yanked versions included. A gem none of whose versions is still indexed (all yanked or removed) is no package: yanking unindexes a version, and the gems API answers 404 for a gem without an indexed version. [1](https://rubygems.org/pages/data "“We provide weekly dumps of the RubyGems.org PostgreSQL data. This dump is sanitized, removing all user information.” (accessed 2026-10-21)") [2](https://github.com/rubygems/rubygems.org/blob/master/app/models/deletion.rb "“version.update!(indexed: false, yanked_at: Time.now.utc)” (accessed 2026-10-28)") [3](https://github.com/rubygems/rubygems.org/blob/master/app/controllers/api/v1/rubygems_controller.rb "“if @rubygem.hosted? && @rubygem.public_versions.indexed.present?” … “render plain: t(:this_rubygem_could_not_be_found), status: :not_found” (accessed 2026-10-28)")
- **Go**: The module index is crawled over the activity window only: a module without a version cached in the window is inactive anyway. Its `Timestamp` is when the proxy first cached a version, not when it was tagged, so old tags fetched late appear in the crawl; pseudo-versions (commits) are excluded offline, and tagged modules are verified against `proxy.golang.org`'s `.info` `Time`. [1](https://index.golang.org/ "“The feed is served as new line delimited JSON, providing the module path (as Path), the module version (as Version), and the time it was first cached by proxy.golang.org (as Timestamp).” … “'limit': the maximum length of the returned list. Default = 2000, Max = 2000” (accessed 2026-10-21)")
- **Maven Central**: Names come from deps.dev; activity is read from `maven-metadata.xml`. Central lowers its request thresholds over time, so a 429 ends the run for now and it resumes later, never faster. [1](https://central.sonatype.org/faq/429-error/ "“Maven Central is beginning to enforce consumption limits for unusually high-volume traffic.” … “Over time, those thresholds will move downward as we continue the transition toward a more sustainable consumption model.” (accessed 2026-10-21)")
- **Packagist**: Names come from `packages/list.json`; activity from each package's p2 metadata, which lists tagged releases only. [1](https://packagist.org/apidoc "“Listing package names Anonymous” … “The `p2/$vendor/$package.json` file contains only tagged releases.” (accessed 2026-10-21)")
