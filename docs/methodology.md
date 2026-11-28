# Methodology

Paste-ready description of how the dataset is produced. Every rule below is what the code does; where a
rule involves a judgement, the alternative and the reason for rejecting it are stated.

## Sample

Each snapshot holds up to three layers. Each answers its own question:

| Layer | Question | Signals | Measured by |
|---|---|---|---|
| Top *N* | What do the most-used packages do? | all stored signals | the adapters |
| Random *N* | What does a typical active package do? | all stored signals | the adapters |
| Whole registry | How common are Sigstore attestations across a registry, and how has that changed? | attestations only | deps.dev's BigQuery dataset |

The top and random layers go through the same pipeline, so their numbers compare directly. A package drawn
into both is measured once and counted in each (`sample_members` records which layer drew it). The full run
uses *N* = 500 for the top layer and *N* = 1000 for the random layer; the pilot used 50 and no random layer.
The whole-registry layer is third-party data, reported on its own page (`registry.md`) and never mixed into
the matrix.

### Top sample

The top *N* packages of each registry:

| Registry | Ranking source | Frame | Window |
|---|---|---|---|
| PyPI | `hugovk/top-pypi-packages` (BigQuery export) | downloads | 30 days |
| npm | ecosyste.ms seed (1.2 × *N*), re-counted with `api.npmjs.org/downloads/point/last-month` | downloads | last month |
| crates.io | `/api/v1/crates?sort=recent-downloads` | downloads | 90 days |
| RubyGems | ecosyste.ms `rubygems.org?sort=downloads` | downloads | all time |
| Go | ecosyste.ms `proxy.golang.org?sort=dependent_packages_count` | dependents | — |
| Maven Central | ecosyste.ms `repo1.maven.org?sort=dependent_packages_count` | dependents | — |
| Packagist | `/explore/popular.json` (Packagist's own popularity order) | downloads | Packagist-defined |

Go and Maven Central publish no download counts anywhere, so they are sampled by number of dependent
packages instead. The frame is recorded per row (`sample_members.rank_frame`). The two frames select different
populations: dependents favours libraries, downloads favours whatever CI systems install most. Comparisons
across the frame boundary should be read with that in mind. ecosyste.ms is a third-party aggregator. It
only seeds the candidate lists. Where the registry publishes authoritative counts (npm), those counts
replace the seed's. RubyGems has no recent-window ranking, so its all-time order favours long-established
gems.

### Random sample

The top sample says what the packages people install do, not what a typical package does, and it cannot
measure rare signals. Prior work measured whole registries, and sampled where a registry was too large:
Schorlemmer et al. (IEEE S&P 2024) measured a random tenth of Maven Central.

**Population.** A package is *active* if the registry lists at least one release published in the 36 months
before the snapshot. Yanked releases count; deleted ones cannot. A package the registry no longer serves is
no package, even if a name list still holds it.
"Active" keeps out the long tail of abandoned and empty packages, which would push every signal towards 0% and
say little.

**Draw.** For each registry, every package name is listed, the list is sorted and shuffled with a seeded
generator (the seed defaults to the snapshot id), and the shuffled list is walked in order. A name is accepted
if the registry's own metadata shows a release in the window; the first *N* accepted names are the sample.
Drawing uniformly from the full list and rejecting inactive names yields a uniform sample of active packages,
and the registry, not the list, decides whether a package is active. The seed, the list's source and
checksum, and every rejected name with its reason are recorded (`random/draw.json`), so the draw can be
repeated exactly. Names that turn out to be no package (gone since the list was made, or not a valid name) are
recorded too, and left out of the share of active packages the draw estimates.

| Registry | Name list | Activity check |
|---|---|---|
| PyPI | Simple API root (every project) | the project's releases, dated by their earliest file |
| npm | deps.dev `PackageVersions` | packument `time`, versions still published |
| crates.io | daily database dump, `crates.csv` | the dump's `versions.csv` `created_at` |
| RubyGems | weekly PostgreSQL dump (sanitized of user data) | the dump's `versions.created_at`; no indexed version left: no package |
| Go | module index, over the window | `proxy.golang.org` `@latest` and tagged index candidates' `.info` `Time` |
| Maven Central | deps.dev `PackageVersions` | `maven-metadata.xml` `<lastUpdated>` |
| Packagist | `packages/list.json` | p2 metadata, tagged releases |

npm's only complete list is its replication feed, which pages through every change ever made, deleted
packages included, and Maven Central's is a 3.3 GB binary index; their names come from deps.dev, and only
the activity check is first-party. deps.dev's npm list holds 12.6 million names, so it is shuffled inside
BigQuery, ordered by `FARM_FINGERPRINT(seed:name)`, and read only as far as the draw walks. For Go, the index is read over the
window only: a module without a version cached there is inactive anyway. Its `Timestamp` is when
proxy.golang.org first cached a version, not when the version was tagged, so old tags fetched for the first
time during the window appear in the crawl. A pseudo-version is a commit, not a release, and modules with
only pseudo-versions in the window are rejected offline. For modules with at least one tagged version in the
window, the draw verifies the actual release date against `proxy.golang.org` (`@latest`, falling back to
`@v/{v}.info` for the module's highest SemVer tag, highest stable tag and most recently cached tag from the
index), treating Go's zero `time.Time` (`0001-01-01T00:00:00Z`) as undated. Without that check, the snapshot
of 25 October 2026 drew 247 Go modules whose newest stored release predated the 36-month window (old tags
from 2009–2023 first cached by the proxy during the window, plus two `buf.build` modules carrying zero time).
Its Go draw was repeated with the proxy `.info` check on 26 November 2026 with the same seed and name order:
it checked 4,207 names (rejecting 2,900 with only pseudo-versions, 302 with no release in the window, 2
undated and 3 not served by the proxy) and drew 1,000 active modules.

RubyGems' dump keeps gems whose every version has been yanked or removed, but RubyGems no longer serves them:
yanking unindexes a version (source `rubygemsDeletion`), and the gems API answers 404 for a gem with no
indexed version (source `rubygemsApiGems`). Such a gem is therefore recorded as no package, like a PyPI
project deleted since the list was made, and the draw moves on to the next name. A yanked version still dates
a gem that keeps an indexed one. The rule exists because without it the snapshot of 25 October 2026 drew 413
such gems among its 1000 RubyGems packages. All 413 answered 404 during `fetch` and none had an indexed
version in the dump, while each of the 587 gems that answered had one. Most were single-version gems published
in March and April 2024 under generated-looking names. Left in, they would have cut the RubyGems layer to
587 measurable packages against 1000 elsewhere, with 413 empty rows, and the share of active packages the
draw estimates would have counted packages nobody can install.

npm's security holding packages are no package either. When npm takes a package down it unpublishes its
releases and publishes `0.0.1-security` in their place (then `0.0.1-security.0`, `.1`, … when the name is
taken down again), described as `security holding package` (source `npmSecurityHolding`). Those versions
are npm's, not the publisher's, and are never a release (see *Snapshot and versions*). A package whose only
listed versions are placeholders is not an active package: installing it gets npm's placeholder, and its
"latest release" was published by npm, so it would put npm's takedowns into every signal and into the malware
table with negative "hours to report" (the report came before the placeholder). The draw rejects such a name
as no package and moves on. The snapshot of 25 October 2026 was drawn before this rule, and 48 of its 1000 npm
names had only placeholders left. Its npm draw was repeated with the rule on 24 November 2026, with the same seed
and name order: it rejected 64 placeholder-only names, the 48 among them, checked 5,769 names in all and drew
1000 active packages. None is in the top layer. A sampled package found to be no package at extraction is
recorded in `packages.not_package` and left out of every count; none is left in that snapshot.

The random layer is backfilled over the same quarters as the top layer (from 2024Q1). Packages that are still publishing are
followed back, but those quarters describe *today's* active packages in the past, not the registry as it was
then (survivorship). Spam packages, which some registries host in large numbers, are part of the population
and stay in the sample: filtering them would need a classifier, and a random sample full of spam is a
finding in itself. Spam the registry has since removed is no package, though (RubyGems, above).

### Statistics

Every share is reported with its 95% Wilson interval (`lo`, `hi` in `aggregate.json`; `pct_lo`, `pct_hi` in
the CSVs; in brackets in the tables). At these sample sizes:

| *n* per registry | true 2% | true 10% | true 50% |
|---|---|---|---|
| 500 | 1.1–3.6% | 7.7–12.9% | 45.6–54.4% |
| 1000 | 1.3–3.1% | 8.3–12.0% | 46.9–53.1% |

With 1000, a share is known to about ±3 points, and differences between registries or between the two
samples of about 4 points become detectable (80% power, α = 0.05, near 10%).

- **Intervals, not tests.** 7 registries × 4 matrix signals × 2 samples make too many comparisons for per-cell
  significance testing. Where two intervals do not overlap, the difference exceeds sampling error. Inferred
  shares keep their "≥": an interval cannot repair a lower bound.
- **Rare signals.** At 2% adoption, 1000 packages yield about 20 hits. For Sigstore attestations the
  whole-registry layer gives the exact count; for other rare signals the interval stays wide.
- **Subgroups divide *n*.** A quarter's share rests on the packages that existed then, so its interval is
  wider than the latest release's.

### Whole-registry layer

deps.dev's BigQuery dataset records, for every version of every package it indexes, the attestations it found
and whether it verified them (Sigstore bundles with sigstore-go), with source repository and commit. The layer
reads one deps.dev snapshot (the newest at or before the census snapshot; deps.dev snapshots weekly) and, as
the census does with its own anchors, takes each package's newest release at each quarter's end and at the
snapshot. It reports how many carry an attestation, how many deps.dev verified, and how many name a commit,
over all packages and over active ones. The active share sits beside the random layer's own measurement of
the same mechanism, whose 95% interval it should usually fall within.

It covers one family of signals: Sigstore attestations on npm, PyPI and RubyGems, and none recorded for Maven
Central. It says nothing about GPG, MFA, crates.io trusted publishing, Go's checksum database or Packagist.
`scripts/check-depsdev.ts` compares deps.dev with this project's own reading for the latest release of every
sampled package, rerun per snapshot and archived as the source `depsDevAgreement`; on the pilot snapshot the
two agreed on all 55 attested releases.

The dataset is read through the BigQuery sandbox, the one source behind a login. Each query is stored with
its SQL, parameters, the deps.dev snapshot it read, the bytes it processed and its job id
(`data/bigquery/{snapshot}/`), and a rerun reuses a stored result. deps.dev licenses the data it generates
(here, whether it verified an attestation) under CC-BY 4.0, and every page using it credits deps.dev; the data
it aggregates (package names, the attestations themselves) stays under each registry's terms. So only counts
are committed, and the npm and Maven name lists stay local.

## Snapshot and versions

A snapshot is identified by its start time (UTC, minute resolution). All quarter boundaries are computed
relative to that instant, never to the time a later stage happens to run, so `fetch` and `extract` always
agree on which releases to read.

For every package we store two kinds of version:

- **Latest**: the registry's own notion of the current release (PyPI `info.version`, npm
  `dist-tags.latest`, crates.io `default_version`, RubyGems `version`, Go `@latest`; when a cached
  index predates a newly published release, or `@latest` returns 404 while `@v/list` has tags,
  extraction falls back to the newest dated or listed release). Maven Central uses the stable version
  deployed last: `maven-metadata.xml`'s list is not always in deploy order (metadata rebuilt from old
  repositories is sorted by version) and its `<release>` element can name an alpha, so the versions are
  ordered by the dates of the artifact's directory listing first, and where that order is in doubt the
  candidates (the last stable version in deploy order, the last in metadata order, the highest by version
  number) are dated by their POM's `Last-Modified` and the newest wins, ties to the highest version
  (limitation 5). Packagist uses
  the newest stable tag, because it has no "current" field, falling back to the newest tagged
  pre-release when no stable tag exists or the default branch when a package tags no releases.
- **Quarter anchors**: for each quarter from 2024Q1 to the last completed quarter, the newest stable
  release, by publish date, published at or before the quarter's end, among the releases the registry
  still lists today; yanked releases are excluded. It approximates the release a default install would have
  resolved at that moment, read with present-day metadata: a release yanked or unpublished since is never an
  anchor, even for a quarter in which it was installable (limitation 7). Pre-releases are excluded, since a
  default install skips them. For Go and Maven Central, whose versions cost one request each to date, the
  anchor is found by binary search over the version list (below). A release can anchor several consecutive
  quarters. A quarter before the package's first release has no anchor, which means "did not exist yet",
  not a missing value.

npm's security holding versions (`0.0.1-security` and `0.0.1-security.N`; see *Random sample*) are not
releases: they are never the latest release or a quarter anchor, are not counted as withdrawn when npm
replaces one with the next, and OSV is not asked about them. A `5.0.0-security.0` is a real release and is
kept.

Release dates come from: PyPI, the earliest `upload-time` among the release's files; npm, `time[v]`;
crates.io, `created_at`; RubyGems, the earliest `created_at` among platform builds; Go, `@v/{v}.info`
`Time`; Maven Central, the `.pom`'s `Last-Modified` header; Packagist, `time`.

Go's proxy and Maven's metadata list versions without dates, and each date costs one request. Anchors are
therefore found by binary search over the ordered stable version list (SemVer order for Go, deploy order
from the directory listing for Maven): per quarter, the last release in list order dated at or before the
quarter's end. This returns the exact anchor whenever publication order matches list order. A backport
published after a newer line (a `1.2.9` after `1.3.0`) can shift an anchor by one release.

Withdrawn releases, per registry: PyPI leaves out a release whose every file is yanked; crates.io leaves out
yanked versions; RubyGems, npm and Packagist no longer list yanked, unpublished or soft-deleted versions, so
they are never seen; npm's deprecated versions and Go's retracted versions still install and stay eligible;
Maven Central allows no withdrawal.

## Census dimensions

The paper measures six dimensions per release, in the top and the random sample, at the snapshot and per
quarter since 2024Q1 (`paper.md` and `paper/*.csv` in each snapshot's folder):

1. **Trusted publishing**: `true`, `false` or `unknown` per release (`identity_publish`). Read the other way
   round it is the *publishing credential* (trusted publisher, account credential, unknown); that view is the
   same field, not a separate signal. No response shows whether an account credential was a token or a login
   session, or whether it was long-lived or expiring, so the census does not tell them apart. npm and
   crates.io report it per release; PyPI and RubyGems show it only through an attestation (RubyGems also on the
   version page), so an upload without one is `unknown` and their shares are lower bounds. Maven Central has no
   mechanism. On Go and Packagist it is not applicable: the forge account publishes.
2. **Signed claim strength**, one ladder per release: none < signed < source named.
   - *Signed*: a signature exists, but its signed content names no source: Maven's PGP `.asc` (present, not
     verified), a Sigstore certificate that names no repository (PyPI's Google Cloud publishers), a Maven
     `.sigstore.json` bundle whose certificate names no source.
   - *Source named*: the Sigstore certificate (PyPI, RubyGems, Maven) or the SLSA statement (npm) names
     repository and commit. Each Maven bundle is placed by what its own certificate names.
   - RubyGems without an attestation is `unknown`, not none: legacy `gem cert` signatures are not exposed.
     crates.io, Go and Packagist have no signing mechanism.
   - Repository, commit and workflow are stored apart (`package_versions.claim_repository`, `claim_commit`,
     `claim_workflow`; `claims.csv`), so a claim naming a repository without a commit, or a commit without a
     workflow, is counted (`aggregate.json` `claimSplit`). The counts say whether two levels are enough.
   - Reported as two adoption columns: *Signed* (signed or source named) and *Source named*.
3. **Trust downgrade**, derived from 1 and 2 (*Trust downgrades* below).
4. **Eligible-release denominators**: each per-package mechanism over all sampled packages and over those
   whose latest release was published on or after the mechanism's launch in that ecosystem
   (`src/facts/launches.ts`, each date cited from the announcement; *Eligible releases* below).
5. **Activity context**: the share of packages with no release in the 36 months before the snapshot.
6. **Quarterly reconstruction** of 1 and 2: the quarter anchors (*Snapshot and versions*).

The survey dimensions are curated per ecosystem with cited sources: token lockout (only trusted publishing may
publish; governance table, `token_lockout`), MFA (registry policy, `mfa_required`), registry integrity (npm
registry signatures and Go's checksum database, entry point (F) of the threat coverage matrix) and the threat
coverage matrix. Two package-level observations are reported beside them, not as adoption columns: crates.io's
per-crate `trustpub_only` (the crate's current setting), and RubyGems' per-gem `rubygems_mfa_required` (footnote
data).

### Eligible releases

A release published before a mechanism existed cannot carry it, so a share over all packages mixes adoption
with age. For each per-package mechanism, the eligible denominator keeps the packages whose latest release was
published on or after its launch:

| Ecosystem | Trusted publishing | Signed | Source named | Token lockout |
|---|---|---|---|---|
| npm | 2025-07-31 | 2023-09-26 (provenance GA) | 2023-09-26 | – (not visible) |
| PyPI | 2024-11-14 (visible only through attestations; launched 2023-04-20) | 2024-11-14 | 2024-11-14 | – |
| crates.io | 2025-07-11 | – | – | 2026-01-21 |
| RubyGems | 2023-12-14 | 2024-12 (the release adding `gem push --attestation`) | 2024-12 | – |
| Maven Central | – (no mechanism) | always (PGP mandatory) | 2025-01-28 (Portal validates bundles) | – |

The dates are the announcements' (`LAUNCHES` in `src/facts/launches.ts`, each with its quoted source). Go and
Packagist have none of these mechanisms.

## Signals

Each stored version is measured on seven signals. Each signal takes one of three values: `true`, `false` or
`unknown`. `unknown` means the registry's data does not settle the question. It is never converted to
`false`. The stored signals are what each adapter read; several read one Sigstore bundle. When aggregating,
further signals are derived from them (`src/stages/derived.ts`), so that each mechanism is counted once, and
the stored rows are left as they are. Three are reported as adoption across registries (the matrix, the
quarterly series and their charts, `MATRIX_SIGNALS`): trusted publishing, *Signed* and *Source named* (see
*Census dimensions*).

Two booleans (trusted publishing, provenance attestation) would be the obvious model, but they do not
survive contact with the registries. crates.io reports trusted publishing but has no attestation scheme.
PyPI reports attestations, from which trusted publishing can only be inferred. Maven Central mandates
GPG signing and has no OIDC equivalent. Go mandates transparency-log inclusion and has no publisher
accounts at all. Packagist has no signing mechanism of any kind. Two booleans would score Maven and Go
at zero, which is precisely backwards, so each mechanism gets its own signal:

| Signal | Meaning | Kind | In the matrix |
|---|---|---|---|
| Trusted publishing | Published through the registry's OIDC trusted publisher; `false` is an account credential | stored | yes |
| Signed | The signed-claim ladder at signed or above: any signature, whatever its content names | derived (with the claim columns) | yes |
| Source named | The signed-claim ladder's top: the signed content names repository and commit | derived (with the claim columns) | yes |
| Sigstore attestation | Any Sigstore attestation by the publisher's CI, whatever its predicate | derived | no: a rung of the ladder |
| PGP signature | A PGP signature uploaded with the release (Maven Central) | derived | no: Maven's *Signed* |
| Registry integrity | The registry itself vouches for the artifact's hash with a signature | stored | no: entry point (F) of the coverage matrix |
| Publisher signature | Signed by the publisher or the publisher's CI: PGP, or Sigstore | stored | no: split into the two derived signals |
| SLSA provenance | An SLSA provenance statement, signed by the builder | stored | no: a predicate of the Sigstore attestation |
| Source link | The release is tied to a source commit by someone other than the uploader's own machine | stored | no: a different fact per registry |
| Transparency log | Inclusion in a public append-only log | stored | no: the Sigstore bundle or Go's checksum database again |
| MFA enforced | MFA required for the account that published | stored | no: registry policy; RubyGems-only observation |

The derived signals, per release:

| Registry | Sigstore attestation | PGP signature |
|---|---|---|
| npm | `dist.attestations` present (stored transparency log) | no mechanism |
| PyPI | PEP 740 provenance on any file (stored publisher signature) | no mechanism (PGP removed in 2023) |
| RubyGems | non-empty attestation list (stored transparency log); an empty list is a real negative for Sigstore | no mechanism (legacy gem signing is X.509, not exposed) |
| Maven Central | `.pom.sigstore.json` or `.jar.build.slsa` present (stored transparency log, SLSA provenance) | `.asc` present (the stored publisher signature, when its evidence is the `.asc`) |
| crates.io, Go, Packagist | no mechanism | no mechanism |

A Sigstore attestation is one signal whatever its predicate, so a PyPI attestation with the publish predicate
and an npm one with SLSA provenance both count. What they carry is reported beside it, per latest release
(`sigstore.md`, `aggregate.json` `attestations`): an SLSA provenance predicate or another (the stored SLSA
provenance signal), and whether the attestation names the source commit (the stored source link). In the 25
October 2026 cache every PyPI attestation uses PyPI's publish predicate and every RubyGems one is a bare
message signature, which is why SLSA provenance alone would read 0% for both.

Two pairs need explaining, because they look alike and are not:

- **Publisher signature vs registry integrity.** A publisher signature says "the people who control this
  project produced these bytes". A registry signature says "these are the bytes the registry received".
  Both detect tampering *after* upload, for example by a mirror or a CDN. Only the first can detect an
  upload by someone who stole the publisher's token, because the registry signs that upload too. npm's
  `dist.signatures` and Go's checksum database are the same kind of guarantee, so they share one signal.
- **SLSA provenance vs source link.** SLSA provenance is a statement *by the build system*: "I built this
  artifact from commit X with workflow Y". The weaker source link only establishes which commit the release
  corresponds to. It is recorded when the commit comes from a party the uploader cannot simply contradict:
  the CI provider's certificate in a Sigstore signature (PyPI, RubyGems, Maven), the CI provider's signed
  OIDC token (crates.io trusted publishing), or the registry resolving the tag itself (Go proxy `Origin`,
  Packagist). Commits the uploader's own tools assert are not counted: npm `gitHead`, crates
  `.cargo_vcs_info.json`, RubyGems `source_code_uri`. Every SLSA statement is also a source link.

**Why the other stored signals are not in the matrix.** The ladder reads them: *Signed* and *Source named*
replace the Sigstore attestation and PGP signature columns, and registry integrity is reported where it acts,
under entry point (F) of the threat coverage matrix (npm's registry signatures do not count there, since no
client checks them before install; Go's checksum database does).

- **Publisher signature and SLSA provenance** read the Sigstore bundle (and, on Maven, the PGP signature) that
  the derived signals count once. Publisher signature mixed two mechanisms on Maven (PGP and Sigstore), and
  SLSA provenance is one predicate a Sigstore attestation can carry: on npm always, on PyPI and RubyGems never
  in the cache. The ladder's *Signed* replaces both, with the predicate kept as a detail.
- **Source link** is recorded per registry by the rule above, but the rule yields different facts. On npm it
  is SLSA provenance itself (npm accepts attestations only with an SLSA predicate), so the column repeats
  another. On PyPI, RubyGems and Maven it is the Sigstore attestation's certificate, so it measures whether the
  release is attested. On crates.io it is trusted publishing. On Go and Packagist it is the registry's own
  record of the tag it resolved, present by construction for every release a VCS-based registry serves
  (Packagist 100%), and on Go missing only where the proxy cached a version before it recorded `Origin`. A
  34% next to a 100% would compare attestation adoption with a distribution model. One comparable definition
  ("a signed attestation binds the commit to the artifact") would be the publisher-signature column again for
  the Sigstore registries and *no mechanism* elsewhere, so the column is dropped from the matrix instead. The
  binding is described per ecosystem instead (*Source binding* below). In the threat coverage matrix the
  signed part is listed under (B) as a mechanism that does not count (it records, it prevents nothing), with
  its measured share for npm, PyPI, RubyGems and Maven.
- **Transparency log** is, on npm, PyPI, RubyGems and Maven, the Sigstore bundle (every bundle is logged in
  Rekor), and on Go the checksum database lookup that is also registry integrity. It repeats another column in
  every registry; the Sigstore attestation is read from it where it is the bundle.
- **MFA enforced** is not observed per release anywhere but RubyGems. PyPI requires 2FA of every account, but
  asks for it at login; uploads authenticate with an API token or trusted publishing, and no response shows
  which. npm requires 2FA of high-impact maintainers; turning that rule into a per-release value by download
  counts would measure the download threshold, not adoption. Both are `not_exposed`, and the mandates are registry policy facts (`mfa_required` in the governance table: who
  must use MFA, since when, with the source). RubyGems' `metadata.rubygems_mfa_required` is a real per-version
  observation: the publisher opts the gem in, and that version and every later one can only be pushed by an
  owner with MFA (source `rubygemsMfaOptIn`). It is reported as a RubyGems-only note in the governance table
  and in the threat coverage matrix under (A), not as a column.

Separately, each ecosystem × signal pair has an **availability** class:

- **observable**: the registry reports it per release, and `false` is a real negative;
- **inferred**: derived indirectly. Usually only `true` is conclusive, so the reported share is a lower bound;
- **not exposed**: the mechanism exists, but the public API does not reveal who uses it;
- **no mechanism**: the ecosystem has no such feature. For MFA, this means there is no way to *require* it for
  a publish. Releases are recorded `false`, but no percentage is reported.

A *mandatory* flag marks signals required registry-wide by policy. The reason for each class is stored
with it (`signal_availability.notes`); [registries.md](registries.md) lists the endpoint and field behind
every signal.

### Detection rules

| Registry | Signal | Rule | Availability |
|---|---|---|---|
| PyPI | identity | PEP 740 `provenance` on any file ⇒ `true`, else `unknown` | inferred |
| PyPI | signature, tlog | `provenance` on any file of the release ⇒ `true`, else `false` | observable / inferred |
| PyPI | SLSA | provenance object of one attested file contains predicate `https://slsa.dev/provenance/v1` | observable |
| PyPI | source link | that provenance object's Fulcio certificate carries a source repository digest | observable |
| PyPI | claim | that certificate's Source Repository URI, Digest and Build Config URI, apart | observable |
| PyPI | MFA | not read: the 2FA mandate is policy (governance table) ⇒ `unknown` | not exposed |
| npm | identity | `_npmUser.trustedPublisher` present | observable |
| npm | signature, tlog | `dist.attestations` present (Sigstore, signed by the publisher's CI; Rekor) | observable / inferred |
| npm | registry integrity | `dist.signatures` present | observable, mandatory |
| npm | SLSA, source link | `dist.attestations.provenance.predicateType` is SLSA provenance | observable |
| npm | claim | the SLSA statement at `dist.attestations.url`: `resolvedDependencies[0]` (repository, commit), `externalParameters.workflow` (workflow) | observable |
| npm | MFA | not read: the high-impact rule is policy (governance table) ⇒ `unknown` | not exposed |
| crates.io | identity | `trustpub_data` non-null | observable |
| crates.io | source link | `trustpub_data.sha` present | observable |
| crates.io | token lockout (package) | crate `trustpub_only` (current value) ⇒ `true` / `false`; field absent ⇒ `unknown` | observable |
| RubyGems | identity | version page "Pushed by": trusted publisher ⇒ `true`, user (API key) ⇒ `false`, absent (pre-tracking) ⇒ `unknown`; an attestation also ⇒ `true` | inferred |
| RubyGems | signature | `/api/v1/attestations/{g}-{v}.json` non-empty ⇒ `true`, else `unknown` | inferred |
| RubyGems | SLSA | a bundle carries an in-toto statement with an SLSA predicate | observable |
| RubyGems | source link | a bundle's Fulcio certificate carries a source repository digest | observable |
| RubyGems | claim | the first readable certificate's repository, commit and workflow, apart | observable |
| RubyGems | tlog | same endpoint non-empty ⇒ `true`, else `false` | observable |
| RubyGems | MFA | `metadata.rubygems_mfa_required == "true"` | observable |
| Go | registry integrity, tlog | `sum.golang.org/lookup/{m}@{v}` returns 200 | observable, mandatory |
| Go | source link | proxy `.info` `Origin.Hash` present ⇒ `true`, else `unknown` | inferred |
| Maven | signature | HEAD `{a}-{v}.pom.asc` or GET `.pom.sigstore.json` returns 200 | observable, mandatory |
| Maven | SLSA | HEAD `{a}-{v}.jar.build.slsa` returns 200 (slsa-github-generator naming) | observable |
| Maven | source link | Sigstore bundle certificate carries a source digest, or `.jar.build.slsa` present | observable |
| Maven | tlog | `.pom.sigstore.json` present | observable |
| Maven | claim | the `.pom.sigstore.json` certificate's repository, commit and workflow, apart | observable |
| Packagist | source link | `versions[v].source.reference` present | observable |

All remaining pairs are *no mechanism* or *not exposed*. They are listed with reasons in `signal_availability`
and in `src/facts/index.ts`.

**PyPI "any file" rule.** A release counts as attested when *any* of its files carries provenance. The
attestation is produced by the publishing workflow, so one attested file shows that the release went
through it. Releases that pair an attested sdist with wheels built elsewhere are common, and an "all
files" rule would score them as non-adopters. `evidence` records the attested/total file count, so the
stricter rule can be re-derived from the data. SLSA and source link are read from the provenance object
of the first attested file, because publishing workflows attest every file of a release the same way.

## Aggregation

Each sample layer is aggregated and reported on its own: the top layer in the snapshot's folder, the random
layer in `random/`, and the two side by side in `layers.md`. Denominators are packages. A package contributes
its latest version to the matrix and at most one anchor to each quarter. The headline share is `true / n`, so
`unknown` counts as not adopted, with its 95% Wilson interval (see *Statistics*). `true / (true + false)` is
reported alongside it as `pct_known`. Inferred cells with unknowns are marked "≥".

### Columns read from one mechanism

With the Sigstore bundle counted once, one pair of matrix columns is still read from one mechanism:

| Registry | Matrix columns | Mechanism |
|---|---|---|
| PyPI | trusted publishing, Signed | a PEP 740 attestation on any file of the release; trusted publishing is inferred from it |

*Source named* is a subset of *Signed* everywhere, by construction of the ladder.

Every table and chart that shows these columns groups them: `⇄` in the tables, one capsule spanning both
cells in the matrix chart, and a note on the adoption charts. RubyGems' identity column reads the version
page as well as the attestation, and npm's reads `_npmUser.trustedPublisher`, so neither repeats another
column.

### No aggregated score

The signals are not summed into a per-platform score. Any sum needs weights across ecosystems, between strong
and weak evidence and between kinds of evidence, and no threat model in this study justifies them: on the
pilot, the order of four registries changed with the weight given to weak evidence. The threat coverage
matrix shows instead which mechanisms address which entry point.

### Threat coverage matrix

`src/facts/coverage.ts`, `coverage.md`, `coverage.csv` and `charts/coverage.svg` map each ecosystem against the
attacker entry points of the paper's Figure 1:

| | Entry point |
|---|---|
| A | steal a maintainer account or token |
| B | tamper with source on the forge |
| C | poison the CI workflow or its build cache |
| D | bypass CI and upload directly with a stolen credential |
| E | publish a new malicious package or typosquat |
| F | tamper with a mirror or the registry's served artifacts |
| G | run code through an install hook |
| H | run code on import or at runtime |

A mechanism addresses an entry point only if it **prevents** the attack, or lets a client **reject the
release before it is installed**. Detection after the fact does not count: provenance used to investigate
afterwards, monitoring, scanning that does not block the upload, advisories. Consequences:

- (A) covers both a taken-over account and a stolen token. MFA asked only at login does not protect a token
  already issued, so it is at most *partial*; trusted publishing does not count while account tokens still
  work; only locking tokens out does: npm's "Require two-factor authentication and disallow tokens" and
  crates.io's Trusted Publishing Only mode (`trustpub_only`, measured per crate). PyPI and RubyGems document no
  lockout (governance table, `token_lockout`).
- (D): the same lockouts, and a client that refuses a release with weaker evidence than an earlier one
  before installing it (pnpm's `trustPolicy: no-downgrade`, opt-in by the consumer). `npm audit signatures`
  does not count: it checks a tree already installed.
- (B): a provenance attestation records source and build but prevents nothing.
- (C) is *n/a* for Go and Packagist, by construction: the registry serves the repository content at the
  tagged commit, so there is no build step or upload to poison.
- (E): owned namespaces are enforced; confusable-name checks and scanning that blocks the upload are always
  on but incomplete (*partial*); scanning that does not block, and takedowns after a report, do not count.
- (F): a hash protects only if the client gets the expected hash from a source the mirror cannot alter. Go's
  checksum database does, checked by default before a module is used. npm's registry signatures
  (`dist.signatures`) are checked only by `npm audit signatures`, after install, so npm (F) is none. Index
  hashes served by the same mirror, and lockfiles written from it (trust on first use), do not count.

Each mechanism that counts has a level:

- **enforced**: on by default or mandatory, and checked by the default client or the registry;
- **partial (registry)**: always on, but covers only part of the entry point;
- **opt-in**, with who has to act: the **maintainer** (npm's disallow-tokens setting, crates.io's Trusted
  Publishing Only mode, RubyGems' per-gem MFA requirement, scopes) or the **consumer** (pnpm's `trustPolicy:
  no-downgrade`, a PGP-checking build plugin, `--only-binary`);
- **none**: no mechanism. A cell is **n/a** when the entry point does not exist in the ecosystem.

The cell takes the strongest level among the mechanisms that count (enforced > partial > opt-in), and an
opt-in cell lists everyone who can act. Mechanisms that exist but do not count are listed with the reason
(trusted publishing alone, provenance, index hashes, `npm audit signatures`, report-driven takedowns), so the
judgement can be checked; per-package ones keep their measured adoption there too.

Two flags are kept apart. *Uncertain* (`?`) marks a cell or mechanism whose sources exist but do not settle it:
whether an API token can turn crates.io's Trusted Publishing Only mode off again, RubyGems' MFA levels (at "UI
and gem signin" a push with an API key needs no one-time code), and whether RubyGems holds a flagged upload.
*Unsourced* (dashed, `†`) marks a cell no curated source backs at all (below).

The matrix adds no claim about a registry. Every mechanism names the curated fact it rests on (a baseline,
governance or Sigstore table cell, or a citation in the registry policy facts), and its sources are that
fact's sources. What the file adds is the judgement which entry point a fact addresses, and whether it
prevents the attack. Where no curated source backs a cell it is marked *unsourced*: (C) for the five upload
registries (nothing in the curated tables covers CI or build-cache poisoning; trusted publishing and
provenance attest the workflow's identity, so a poisoned workflow publishes with valid provenance) and (H)
everywhere (nothing covers code run at import).

### Source binding

How a release is bound to the commit it was built from is a property of the ecosystem, curated in the
Sigstore table (`sourceBinding` in `src/facts/sigstore.ts`; `sigstore.md` and `sigstore.csv`):

| Kind | Meaning | Ecosystems |
|---|---|---|
| signed claim | the build workflow signs a statement naming repository and commit, verifiable by consumers (opt-in per release) | npm, PyPI, RubyGems, Maven Central (optional Sigstore bundle) |
| registry record | the registry stores the commit from the CI's OIDC token; consumers cannot verify it | crates.io |
| by construction | no separate build artifact: the registry or proxy serves the repository content at the tagged commit | Go, Packagist |
| none | no binding | — |

Two bindings rest partly on the data rather than a quoted passage, and are marked so: that RubyGems' and
Maven's attestation certificates name the commit (all 315 RubyGems attestations in the 25 October 2026 cache
do), and that crates.io stores the commit (`trustpub_data.sha`). On PyPI, attestations from Google Cloud
trusted publishers name no repository (58 of 1,268 in that cache).

### Trust downgrades

Per package, the latest release's level against the strongest level of any release published before it. The
ladder combines dimensions 1 and 2:

none < signed < source named < trusted publisher with source named < staged publish

- *Trusted publisher with source named* needs the signed source claim as well, as pnpm's trusted publisher
  needs provenance; *staged publish* is npm's `_npmUser.approver`. On npm the levels are exactly pnpm's
  `trustPolicy: no-downgrade` (source `pnpmTrustChecks`, since pnpm 10.21), so a downgrade there is a latest
  release pnpm would refuse with the policy on.
- crates.io's trusted publishing is an unsigned registry record (`trustpub_data`), its own level above none.
  No ecosystem has both it and a signed level, so where it sits relative to them never decides a comparison.
- "Before" is by publish date, not version. For a stable release, pre-releases are left out of the history.
  Withdrawn releases (yanked, unpublished) are left out, as for the quarter anchors.

A downgrade is what a takeover that publishes from a stolen token looks like, and also what a project that
stops using trusted publishing looks like. The share is reported per sample (`summary.md`, `paper.md`,
`charts/downgrades.svg`), the packages are listed in `trust_downgrades.csv`, and `packages.csv` has every
package's two levels.

It needs every release's level. Where it is computed, and from what:

| Ecosystem | History | Levels in the data | Read from |
|---|---|---|---|
| npm | every release | none, signed, source named, trusted publisher + source, staged publish | the packument: `_npmUser`, `dist.attestations.provenance` (an SLSA statement, which on npm names the source) |
| PyPI | every release | none, signed, trusted publisher + source | per-file `provenance` in the Simple API, and the provenance object of every attested release |
| RubyGems | every release since 2024-11-14 | none, signed, trusted publisher + source | the attestations of every version published since rubygems.org accepted the first one |
| crates.io | every release | none, trusted publisher | `trustpub_data` of every version |
| Maven Central | stored releases only | none, signed, source named | the latest release against its quarter anchors: signatures are probed for those only, so the share is a lower bound |
| Go, Packagist | left out | one level only | modules and Packagist releases carry no signature and no publisher identity |

On PyPI and RubyGems an attestation is issued only through trusted publishing, so an attested release whose
certificate names the source is at the trusted-publisher level, and one whose certificate names none (PyPI's
Google Cloud publishers) is only signed. The reverse does not hold: a downgrade there means the latest release
lost the attestation an earlier one had; it may still have been published through trusted publishing.

### Registry baseline

The per-release signals measure whether an outsider can verify who published a release and from what
source. They say nothing about the protections most ecosystems rely on day to day, and on those a registry
with few signals can be strong: crates.io has no signatures at all, but it pins and checks hashes, never
changes a published version, and offers scoped, expiring tokens. A separate, curated table therefore records,
per ecosystem, what the *default toolchain* does:

| Property | Question |
|---|---|
| Immutable versions | Once published, can a version's files never be replaced or added to? |
| Install checks hash | Does the default client check each download against the registry's hash? |
| Lockfile pins hashes | Does the default lockfile record artifact hashes? |
| Client checks signature | Does the default client check a signature or transparency log, so a compromised registry or mirror is detected? |
| Scoped, expiring tokens | Can publish credentials be limited to specific packages and made to expire? |
| No code at install | Does installing or building leave dependency code unexecuted by default? |

Each cell is `yes`, `partial`, `no` or `n/a`, with a note and primary sources (`src/facts/baseline.ts`;
`baseline.md` in each report). It describes ecosystem defaults, not the sampled packages, and several cells
depend on which client a user runs. Several values changed in
2025–26: npm 12 stopped running install scripts (2026-07), PyPI stopped accepting new files on old
releases (2026-07), Packagist made stable versions immutable (2026-07), and npm limited write tokens to 90
days (2025-11). The backfill quarters predate these changes, so the table describes the snapshot date only.
The table is also drawn as `charts/baseline.svg`.

### Sigstore

Four of the seven registries accept Sigstore bundles: npm (2023), PyPI (2024), RubyGems (2024) and Maven
Central (2025). Each verifies the bundle at upload. No install client checks bundles by default, newer
ones included: uv uploads attestations but does not verify them, pnpm's opt-in `trustPolicy: no-downgrade`
compares the packument's trusted-publisher/provenance fields without verifying them, Yarn only generates
provenance, Bun ignores attestations, and Gradle's opt-in dependency verification knows PGP but not
Sigstore. The only check is npm's opt-in `npm audit signatures`. The bundles are already measured per
release, as a publisher signature and a transparency-log entry. A separate curated table (`src/facts/sigstore.ts`; `sigstore.md` in each report) records the
registry-level facts and, for the other three, the nearest equivalent: Go's own checksum transparency log,
nothing on crates.io (the Cargo Sigstore RFC was closed in 2023), and a stated plan on Packagist.
`charts/sigstore.svg` draws the table alongside the share of sampled latest releases carrying a bundle.

### Governance, containment and withdrawals

A fourth curated table (`src/facts/policies.ts`; `policies.md` and `charts/policies.svg`) covers who may
publish, what keeps malicious packages out and what happens after a bad release. Accounts: whether MFA is
required by registry rule, for whom and since when (PyPI: every account since 2024-01; npm: high-impact
maintainers since 2022-11; RubyGems: owners of gems above 180M downloads since 2022-08, and per gem by opt-in;
crates.io, Maven Central, Packagist: no; Go: no accounts). Governance: owned namespaces, blocking of
confusable names, malware analysis of uploads. Containment: yanking that keeps lockfiles working, restrictions
on author deletion, and whether the default client acts on advisories. Name rules
are read from the registries' code (PyPI `ultranormalize_name`, RubyGems `GemTypo`, crates.io
`canon_crate_name` and its typosquat job, Packagist `TypoSquattersValidator`).

How often the containment tools are used is measured: per package, the versions yanked (PyPI, crates.io),
unpublished or deprecated (npm; unpublished versions keep their entry in the packument's `time` map), or
retracted (Go, from the latest `go.mod`), among versions published since the first quarter boundary
(2024-04-01; crates.io's version walk is complete only from there). Go's retractions are undated and
counted over all time. RubyGems hides yanked versions from every API, Maven allows no withdrawal, and
Packagist's soft-deleted versions are not public, so those three have no counts. Stored in
`package_withdrawals`; reported in the summary, `withdrawals.csv` and `charts/withdrawals.svg`.

### Known advisories

Each package's versions are looked up in OSV, which aggregates the GitHub Advisory Database, the
ecosystems' own databases (PYSEC, RUSTSEC, GO) and the OpenSSF malicious-packages reports (MAL) under one
schema. One `querybatch` per package asks about every stored version (latest and quarter anchors) and
every withdrawn version (yanked, unpublished, deprecated, retracted). It is sent during `fetch`, after the
registry's responses are cached, and replayed from the cache by `extract`. A package OSV was not asked about
has `packages.osv_queried_at` null and is left out of every advisory denominator, so "no advisory" is never
confused with "not checked". Matches are stored in `advisory_matches`, the records in `advisories`.

Databases list one vulnerability under their own ids and cross-reference them as `aliases`. Records sharing
an id, directly or through other records, form one *vulnerability* (alias group), counted once. It counts
as known from the earliest `published` time among its records, and is named by that record. Withdrawn
records are left out. GHSA's `github_reviewed_at` is the *latest* review, and GitHub asks consumers not to
rely on its `database_specific` fields, so neither it nor `nvd_published_at` is used; the NVD API is not
queried either. A vulnerability is a *malware report* when one of its ids is a MAL id.

Reported per ecosystem (`advisories.md`, `advisories.csv`, `charts/advisories.svg`):

- **Exposure**: the share of latest releases with a vulnerability published by the snapshot instant.
- **Known then and now**: for each quarter anchor, whether a vulnerability had been published by the
  quarter's end (what a default install resolved while it was already known) and whether one has been
  published by the snapshot (what it resolved before anyone knew).
- **Malware reports**: every sampled or withdrawn release with one, with its release time, the report's
  first publication and the hours between, and how the registry withdrew it. Release times of withdrawn
  versions come from the same fields as the other release dates; Go's retractions are undated.
- **Database lag**: per database, how many of the vulnerabilities affecting sampled versions it lists, how
  many it published first, and the median days it trailed the first publication on the others.

Every stored version also carries its package URL (`package_versions.purl`, built with packageurl-js), and
`sbom.cdx.json` is a CycloneDX 1.6 SBOM of the sample: the latest version of every package as a component
named by its purl, and the vulnerabilities published by the snapshot that affect them. The purl type for Go
says to lowercase module paths, but module paths are case-sensitive; packageurl-js keeps the case, and so
does this dataset. No sampled Go module has a mixed-case path.

OSV is queried when `fetch` runs, which can be later than the snapshot instant. Matches therefore reflect
the records as they were then; only the "known by" times are cut at the snapshot. A record changed later
(a corrected range, a new alias) can change past numbers on a re-fetch. The matching rests on OSV's own
version ranges for each ecosystem, which this project does not re-check.

### Publishing credential

Trusted publishing read the other way round: `true` is a trusted publisher, `false` an account credential,
`unknown` either. It is the same field, not a separate signal. `false` is a real negative on npm
(`_npmUser.trustedPublisher` absent), crates.io (`trustpub_data` null) and RubyGems (the version page names a
user). Maven has no trusted publishing, so every upload uses an account credential (a Portal token). PyPI
shows trusted publishing only through attestations; its per-file "Uploaded using Trusted Publishing?" field
sits behind a bot challenge and is not read, so credential uploads stay `unknown`. No response shows whether an
account credential was a token or a login session, or whether it was long-lived or expiring, so the census
does not tell them apart. Go and Packagist have no upload. Reported as `charts/publish-auth.svg` and in the
summary.

### Post-quantum exposure

A third curated table (`src/facts/pqc.ts`; `pqc.md` and `charts/pqc.svg` in each report) asks what a
cryptographically relevant quantum computer would break. It covers the whole chain: install hash, publisher
signature, registry signature, transparency log, TLS, publish credential and MFA. Each cell names the
primitive and is classed as post-quantum safe (hash of at least 256 bits, symmetric secret), partly safe
(a hash-chained log with classical checkpoint signatures; hybrid TLS with classical certificates; TOTP
next to WebAuthn), quantum-vulnerable (RSA, ECDSA, EdDSA) or weak already (SHA-1, MD5). TLS cells are
measured with `scripts/probe-pq-tls.ts`, whose output is archived as a source (`probePqTls`); signature
algorithms are read from the registries' published keys, Sigstore's trusted root and the sampled Maven
`.asc` files.

Every signature in every ecosystem is classical, Sigstore included. What is already safe is hashing:
install hashes everywhere except Maven and Packagist, and the Merkle trees under Rekor and sum.golang.org.

### Curated facts and their sources

The four curated tables, the advisory method notes, the availability classes and the registry policy facts (`src/facts/`) are
judgements about mechanisms, not measurements, so each value carries its evidence: the id of a source in
[`src/sources/registry.ts`](../src/sources/registry.ts) and the passage quoted from it. `bun run sources`
archives every source under `sources/` (readable text, the access time and the sha256 of the original
response), and `bun test` fails if a quote is not found in its archived copy. Where code is the best
evidence (name-similarity rules, checksum checks, Bundler's and Cargo's verification), the source is the
file in the registry's or client's repository. Claims that something does *not* exist (PEP 458 is not
deployed, a token type never expires) cite the closest primary source; an absence cannot be quoted. The
"verified" date on each table is the newest access date among its sources. All sources are listed with
their access dates in [sources.md](sources.md).

## Reproducibility

Every raw response is stored gzipped, per snapshot (`data/cache/{snapshot}/`, git-ignored), and its URL,
sha256, size, HTTP status and fetch time are appended to the snapshot's manifest. A new snapshot fetches
everything afresh. The manifest grows to tens of megabytes at scale, so it is not committed: the committed
`requests.json` summarises it (responses per host and status) with its sha256, and the manifest itself is
published with the snapshot's cache release (see below). Every signal row names its rule, the endpoint and
field it is read from (`signal_source`, the same for every release), and the URL and sha256 of each cached
response this release's value was actually read from (`version_signals.responses`; `response_urls` and
`response_sha256s` in `signals.csv`). A value can rest on several responses, for example Maven's `.asc` and
`.sigstore.json`, and on none when it follows from a policy or from the absence of a mechanism.
`extract` reads only from the cache and makes exactly the requests `fetch` made, so the dataset can be
rebuilt offline from the cached payloads. The sources of the curated facts are archived and committed
(see above).

**Responses fetched after the snapshot's run.** The snapshot of 25 October 2026 was fetched from 25 to 28
October. Later changes to the rules needed responses that run had not made, and they were fetched into the same
snapshot afterwards, each with its own `fetchedAt` in the manifest: 41 on 22 November 2026, 17,373 on 24
November 2026 between 12:33 and 15:28 UTC, and 6 on 25 November 2026 retrying an HTTP 403 (the npm draw repeated with the placeholder rule and the replacement
packages; Maven directory listings, the probes for versions the deploy order chose, and `.jar.asc`; RubyGems
attestations since 2024-11-14; OSV queries for the new version sets). A further 5,026 were fetched on 26
November 2026 between 08:51 and 09:16 UTC for the paper's dimensions: 951 npm attestation bundles (the SLSA
statements of the kept attested releases), 4,062 PyPI provenance objects (every attested release in the trust
history), and 13 Maven Central responses (POM dates for the "latest" candidates, the probes of the three
releases that rule chose, and one OSV query). On 26 November 2026 between 09:46 and 10:29 UTC, 3,615 further
responses were fetched to repeat Go's random draw with the proxy `.info` activity check (517 during `rank`
and 3,098 during `fetch` for the replacement Go modules). They describe the registries a month after the snapshot instant. Quarter anchors, dates and activity are still cut at the snapshot instant, so only a
change to a response itself (a version deployed, an attestation added or removed in between) can differ.

**The published cache.** Each snapshot's responses are published as a GitHub release (`cache-{snapshot}`),
one archive per registry. Registry responses name people (npm maintainers and publishing accounts, PyPI
authors, crates.io publishers and owners, RubyGems authors, owners and pushers, Packagist authors, OSV
credits), and the repository is public, so nothing that names a person is published:

- *Field-level redaction.* Each adapter lists the fields that name people (`PERSONAL_DATA`), and their values
  become placeholders of the same type: an array keeps its length, so maintainer counts survive, and an object
  keeps the keys a signal reads (npm `_npmUser.trustedPublisher`; a RubyGems user push still links a profile,
  `/profiles/redacted`). Sigstore certificates naming a person's email are blanked. An email pattern runs over
  everything on top. Free text the publisher wrote (descriptions, readmes) keeps any names written into it.
  Package names and repository URLs, which can contain account names, are the identifiers measured and are kept.
- *Signals must survive.* The snapshot is extracted twice, from the original and from the redacted cache, and
  publishing stops unless versions, signals, evidence and package fields are identical.
- *A scan blocks publication.* Any listed field still carrying a value, or any address left in a response or
  in a manifest, stops the publish.
- *Two manifests.* `manifest.original.jsonl` is what was fetched, byte for byte (its sha256 is in
  `requests.json`); `manifest.jsonl` is what was published, each record with the redacted body's sha256 and
  the original's (`originalSha256`).

`extract --cache <folder>` rebuilds a snapshot from the unpacked release. Archived sources are committed with
email addresses replaced, and so are the test fixtures, by the same redaction.

**Draws and queries.** The random draw's seed, name lists (source, sha256, size) and every rejected name are
in `random/draw.json`. BigQuery results are stored per query with their SQL, parameters, deps.dev snapshot,
bytes processed and job id (`data/bigquery/{snapshot}/`).

## Limitations

1. **Inferred lower bounds.** PyPI and RubyGems trusted publishing, and RubyGems' *Signed* and *Source named*
   (legacy gem-cert signatures are not exposed), can only be confirmed, never refuted. Their shares are lower
   bounds.
2. **Registry-applied npm signatures.** npm signs every tarball on serve, including 2016-era tarballs. The 100%
   reflects registry behaviour, not publisher choice.
3. **Source links are not comparable across registries** and are not in the matrix (see *Signals*). Go's and
   Packagist's are the registry's own record of the commit it resolved, not a signature; Go's is missing for
   versions the proxy cached before it recorded `Origin`, and Packagist's is present by construction.
4. **MFA is policy, not observation.** No registry but RubyGems shows whether the account behind a release
   was required to use a second factor, so PyPI's and npm's mandates are reported as registry policy and not
   as adoption. RubyGems' per-gem flag misses the 180M-download rule (owners of such gems must use MFA
   regardless, since 2022-08-15), which cannot be dated per gem because RubyGems publishes only all-time
   download totals.
5. **Maven's "latest" rests on directory listings and POM dates.** The listing dates most version directories but
   not all: directories from Central's bulk imports carry one shared timestamp (`dom4j`'s are all 2005-09-20
   05:47) or none, and an old directory's time can have been bumped later. Where the order is in doubt, the last
   stable version in deploy order, the last in metadata order and the highest by number are dated by their POM's
   `Last-Modified`, and the newest wins. In the 25 October 2026 top sample this picks `commons-collections`
   3.2.2 (not 20040616), `cdi-api` 2.0.SP1 (not the draft 2.0-PFD2), `servlet-api` 2.5, `jackson-mapper-asl`
   1.9.13, `xml-apis` and `persistence-api`. POMs from one bulk import share their time too, so `dom4j` keeps
   20040902.021138, `jackson-core-asl` 1.9.11 and `jstl` 1.1.2 (its 1.2 POM carries an older time). A backport
   deployed last is the latest by this rule (log4j 2.25.5 after 2.26.1). Pre-release qualifiers the rule knows
   include `SNAP`, `PFD`, `EDR`, `PRD`, `Draft` and `DevPreview`. The quarter-anchor binary search uses the
   listing's order.
6. **Maven dates** are `Last-Modified` headers on repo1.maven.org. They match deploy dates where checked
   (Guava 33.4.8: 2025-04-14 in both). A re-deployed file would carry a later date.
7. **Backfill reflects present-day metadata.** A release's signals are read as the registry reports them
   now. Retroactive changes, such as npm signing tarballs that predate registry signing, show up in early
   quarters.
8. **Mandates are not retroactive, and not universal.** "Mandatory" describes current policy. Releases from
   before a mandate can lack the signal: 13 of the 19 Maven top-500 latest releases without a PGP signature
   date from 2005–2012 (`javax.servlet:servlet-api` 2.5, `javax.inject` 1, …; `dom4j` and `jackson-core-asl`
   only because "latest" picked an old release, limitation 5). Six are recent Red Hat or Java EE artifacts (`javax.validation`,
   `hibernate-jpa-2.1-api`, `cdi-api` 2.0.SP1, `resteasy-jaxrs`, `jboss-logging-processor` and
   `-annotations`, 2017–2025), whose `.asc` is absent (HTTP 404) although other artifacts of the same groups
   are signed: the requirement is not applied to every release Central serves. Where a release has no POM
   signature, the jar's `.asc` is probed too: `commons-httpclient` 3.1 signs only its jar. Go modules last
   released before the proxy recorded `Origin` have an unknown source link.
9. **Signals are coarse.** A signal says which kind of evidence a release has, not how strong that instance
   is: a Sigstore signature from CI and a PGP signature made on a developer's machine are both a publisher
   signature. The threat coverage matrix says which entry point each mechanism addresses, but it is a
   curated judgement, and where no curated source backs a cell it is marked unsourced rather than filled in.
10. **Advisory coverage differs by ecosystem.** OSV counts only what its source databases record, and which
    databases cover an ecosystem differs (the database table in `advisories.md` shows it per snapshot). A
    lower share of affected releases is not by itself evidence of fewer vulnerabilities.
11. **npm and Maven's random populations come from deps.dev.** Only their activity check is first-party. A
    package deps.dev does not index cannot be drawn.
12. **Go's name list comes from the proxy's first-fetch index.** `index.golang.org` records every version
    `proxy.golang.org` first cached during the 36-month window; modules whose tagged releases were published
    inside the window but never requested from the proxy before the snapshot cannot be drawn. Activity itself
    is verified from `proxy.golang.org` `.info` `Time` (the VCS commit timestamp), so old tags fetched late
    are rejected.
13. **The random series is survivorship-biased.** Its quarters show today's active packages in the past.
14. **The whole-registry layer is deps.dev's reading.** It sees Sigstore attestations only, and none on Maven
    Central; how far it matches this project's reading is checked per snapshot (`depsDevAgreement`).
15. **Trust downgrades are measured where the data holds at least two levels:** npm, PyPI, RubyGems and crates.io
    over every release, Maven Central over its stored releases only (a lower bound); Go and Packagist have one
    level. On PyPI and RubyGems a downgrade means the latest release lacks the attestation an earlier one had; it
    may still have been published through trusted publishing, which those registries show only through
    attestations. Releases published after the snapshot instant are left out of a history, except the latest
    release itself.
16. **OSV is asked about one version set per package.** When a later rule changes which versions a package
    stores, its OSV query no longer matches the cached one, and extraction treats the package as not asked
    (`osv_queried_at` null; left out of advisory counts) until a new `fetch` asks OSV again.
