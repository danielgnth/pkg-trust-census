# Review fixes — snapshot 20261025-1832Z

All changes are uncommitted. Nothing was re-scraped. `extract`, `aggregate` and `report` were re-run from the cached
responses, and `bun run sources` only regenerated `docs/sources.md`: it archived nothing, and `sources/` is unchanged.
Afterwards `bun test` passes (277 tests) and `bun run typecheck` is clean.

"Before" means the committed outputs at `b9cc68d`; "after" means the regenerated `data/out/20261025-1832Z/`.
Diffing the old and the new database gives exactly three changes, all accounted for below:

- the 48 npm placeholder packages (item 1);
- the PyPI and npm MFA values (item 2);
- guava's versions (see *Incidental findings*).

Every other version and signal value is identical.

## 1. npm security placeholders — real bug, fixed

npm replaces a package it takes down with `0.0.1-security` (and `.0`, `.1`, … on later takedowns). The scraper
treated these as releases.

- **Where they appeared.** A placeholder is already a semver pre-release, so it was never a quarter anchor. It
  reached the data only through `dist-tags.latest` and through withdrawals. Npm's own placeholder churn, such
  as `0.0.1-security` being replaced by `.0`, counted as the publisher "unpublishing".
- **Scope.** 62 cached packuments list only placeholders. 48 of them are in the npm random sample, and none
  in the top sample. One edge case matters: `yargs-parser` `5.0.0-security.0` is a real security backport, so
  the rule is exactly `0.0.1-security(.N)` (`isSecurityPlaceholder`).
- **Rule (documented in the methodology, *Random sample* and *Snapshot and versions*).** Placeholders are
  never a release. They are not the latest, not an anchor, not a withdrawal, and OSV is not asked about them.
  A package whose only listed versions are placeholders is **no package**, the same rule as for RubyGems
  gems whose every version is yanked:
  - The draw's activity check now rejects such names and keeps drawing.
  - For this snapshot the 48 cannot be replaced without new requests. They are recorded in
    `packages.not_package` (new column, migration `0007_package_status`) and left out of every count.
  - `summary.md` shows them in a new "No package" coverage column. npm's random layer was n = 952 until the
    re-draw on 2026-11-24, which replaced the 48 and restored n = 1000 (see *Follow-up*). The table below is the
    state before the re-draw; the current numbers are in *Follow-up*.

| npm random sample | Before | After |
|---|---|---|
| Packages counted | 1000 | 952 (48 no package) |
| Latest release with a known vulnerability | 6% (62/1000) | 3% (25/952) |
| Malware-report rows in `advisories.md` | 150 | 28 |
| …of which placeholder versions | 82 | 0 |
| …with negative "Hours" | 67 | 0 |
| Packages unpublishing ≥ 1 version | 8% (76/1000) | 3% (30/952) |
| Unpublished versions (of versions in window) | 406/16325 | 83/15955 |
| Unpublished versions with a malware report | 85 | 0 |
| Trusted publishing / signature = provenance / registry integrity | 11% / 12% / 100% of 1000 | 11% / 13% / 100% of 952 |

The 40 non-placeholder malware rows that disappear are real malicious releases. They belonged to the 48
taken-down packages, and their packages are no longer in the population. The 25 latest releases that still
carry a malware report are packages npm had not taken down by the snapshot.

## 2. MFA was a policy inference — real problem, fixed

`mfa_enforced` for PyPI was `true` for every release after 2024-01-01, and for npm it was `true` above 1M
weekly downloads. Neither is an observation. PyPI asks for 2FA at web login, and uploads use a token or
trusted publishing; the PyPI help page says this ("During the web login process…"). The npm value measured
the download threshold, not adoption.

- **PyPI and npm `mfa_enforced`** are now `not_exposed`. The npm adapter no longer requests the weekly
  download counts this needed, and the `policySince` helper is gone.
- **MFA is gone from the matrix, `matrix.csv`, `timeseries.csv`, `layers.*`, the adoption charts and the
  overview.** The overview's third panel is now SLSA provenance.
- **New registry-policy row `mfa_required`** in the governance table (`policies.md/.csv/.svg`, new
  "Accounts" group). It records who must use MFA, since when, and the source:

  | Registry | MFA required | Since |
  |---|---|---|
  | PyPI | yes, every account (at login) | 2024-01 |
  | npm | partial: high-impact maintainers; the per-package "Require 2FA and disallow tokens" setting | 2022-11 |
  | RubyGems | partial: owners of gems > 180M downloads; per-gem opt-in | 2022-08 |
  | crates.io | no | |
  | Maven Central | no: optional, portal login only | |
  | Packagist | no: optional, a plan only | |
  | Go | n/a: no accounts | |

- **RubyGems.** `metadata.rubygems_mfa_required` is a real per-version observation: "The version being
  released with `rubygems_mfa_required` set and all the following versions will require you to have MFA
  enabled" (`rubygemsMfaOptIn`). It is kept as a RubyGems-only note in `policies.md` and as a measured
  mechanism under (A) in the coverage matrix, not as a column.

| `mfa_enforced`, latest release | Before top | Before random | After |
|---|---|---|---|
| PyPI | ≥ 94% (470/500) | ≥ 97% (967/1000) | not exposed (policy table) |
| npm | ≥ 79% (395/500) | ≥ 0.3% (3/1000) | not exposed (policy table) |
| RubyGems (per-gem flag) | 24% (121/500) | 31% (310/1000) | unchanged, RubyGems-only note |

## 3. "Source link" was not comparable — dropped from the cross-ecosystem matrix

It was not a bug in the reading, but a column that meant something different in each registry:

- npm: it was identical to provenance.
- PyPI, RubyGems, Maven: it measured whether the release has an attestation.
- crates.io: it was trusted publishing.
- Go and Packagist: it was the registry's own record of the commit it resolved, present by construction.

A single comparable definition ("a signed attestation binds the commit") would just repeat the publisher
signature column for the Sigstore registries and be *no mechanism* everywhere else. So the column is dropped
from the matrix, the series, `layers.*` and the charts. It stays in `signals.csv` with its per-registry rule;
the methodology's *Signals* section explains the decision, and the detection-rules table keeps the
per-ecosystem rule. Its signed part (npm, PyPI, RubyGems, Maven) appears in the coverage matrix as measured
adoption under (B).

Before (top / random): PyPI 41% / 22%, npm 34% / 12%, crates.io 16% / 7%, RubyGems 16% / 6%, Go ≥ 68% / ≥ 98%,
Maven 0% / 0%, Packagist 100% / 100%.

## 4. Maven Central: 476/500 signed although mandatory — mostly real, one selection bug (documented, not fixed in data)

All 24 unsigned latest releases had `.pom.asc` and `.pom.sigstore.json` return HTTP 404 in the cache, so the
scraper did not misread its responses. Grouped:

- **17 releases dated 2005–2012**, before Central required signatures. These are real.
  `javax.servlet:servlet-api` 2.5, `javax.inject` 1, `commons-httpclient` 3.1, `javax.activation` 1.1.1,
  `xml-apis` 2.0.2, `jsr311-api` 1.1.1, `javax.jcr` 2.0, `persistence-api` 1.0.2, `jsr250-api` 1.0,
  `javax.transaction:jta` 1.1, `hsqldb` 1.8.0.10, `asm` 3.3.1, `aopalliance` 1.0, plus the four below that are
  only there because "latest" was mis-chosen.
- **6 recent Red Hat artifacts (2017–2025)**, also real:
  - `javax.validation:validation-api` 2.0.1.Final;
  - `org.hibernate:hibernate-entitymanager` 5.6.15.Final;
  - `org.hibernate.javax.persistence:hibernate-jpa-2.1-api` 1.0.2.Final;
  - `org.jboss.resteasy:resteasy-jaxrs` 3.15.6.Final;
  - `org.jboss.logging:jboss-logging-processor` and `-annotations` 3.0.4.Final (2025).

  Their quarter anchors are unsigned too. Other artifacts of the same groups are signed (`hibernate-core`
  7.4.14, `jboss-logging` 3.6.3), so the requirement is not applied to every release Central serves. Only the
  POM's `.asc` is probed, so a release that signs only its jar would read as unsigned. Checking `.jar.asc`
  needs new requests, which I did not make.
- **Selection bug: "latest" is the last stable entry of `maven-metadata.xml`.** That list is not always in
  deploy order: metadata rebuilt from old repositories is sorted by version, and qualifiers such as `PFD2`,
  `SNAP4` and `DevPreview` slip past the pre-release pattern. Affected in the top 500:
  - `commons-collections` 20040616 (2005) instead of 3.2.2 (2015). 3.2.2 is cached and **is signed**.
  - `dom4j` 20040902.021138 instead of 1.6.1.
  - `javax.servlet:jstl` 1.0.3 instead of 1.2.
  - `jackson-core-asl` 1.9.11 instead of 1.9.13.
  - `javax.enterprise:cdi-api` 2.0-PFD2 (a draft) instead of 2.0.SP1.

  Elsewhere the same problem produces e.g. `scalatest_*` 3.3.0-SNAP4 and `corda-common-logging`
  5.0.0-DevPreview.

**Not fixed in the data.** Choosing latest by version or date changes which versions get probed, and those
probes are not in the cache. `extract` would fail on exactly these packages. Fixing it needs a new `fetch`, so
the snapshot keeps the rule it was fetched with, and the case is documented (methodology, limitations 5 and 8;
`registries.md`, Maven Central).

The proposed fix for the next run:
- choose latest by Maven version order among stable versions, or by newest `Last-Modified` among them;
- add `snap`, `pfd`, `edr`, `prd`, `draft` and glued `preview` to `isMavenPrerelease`;
- probe `.jar.asc` as well as `.pom.asc`.

The binary search over anchors makes the same order assumption.

With the cached 3.2.2 the top count would be at least 477/500; the other four cases are unknown without
requests. Maven top 476/500 (95%) and random 994/1000 (99%) are unchanged in the regenerated output.

## 5. Columns read from one mechanism — fixed by merging at aggregate time

The matrix (`MATRIX_SIGNALS`) has four columns: identity-bound publish, **Sigstore attestation**, **PGP
signature** and registry integrity. The two middle ones are derived from the stored signals when aggregating
(`src/stages/derived.ts`), as you decided. Stored rows are not modified or deleted, and `signals.csv` still
shows every stored signal.

- **Sigstore attestation** counts the bundle once, whatever its predicate:
  - npm, RubyGems: the stored transparency log;
  - PyPI: the stored publisher signature;
  - Maven: the stored transparency log or the `.jar.build.slsa`.
- **PGP signature** is Maven's stored publisher signature when its evidence is the `.asc`. That separates
  PGP from the optional Sigstore bundle, which the stored signal folded together.
- **Publisher signature, SLSA provenance, transparency log and source link** are therefore no longer matrix
  columns. npm's identical signature and provenance columns are gone with them.
- **What each attestation carries** is a detail table on the Sigstore page (`aggregate.json`
  `attestations`): SLSA predicate vs another predicate or bare signature, and whether the attestation names
  the source commit.
- **The one remaining shared pair** is PyPI identity ⇄ Sigstore attestation, since trusted publishing is
  inferred from the attestation. It is marked `⇄` in the tables and drawn as a capsule in the chart.

| Latest release | PyPI | npm | RubyGems | Maven Central |
|---|---|---|---|---|
| Sigstore attestation, top / random | 44% (222/500) / 22% (215/1000) | 34% (170/500) / 13% (128/1000) | 16% (78/500) / 6% (55/1000) | 0% (2/500) / 0% (0/1000) |
| …with an SLSA predicate (top) | 0 | 170 | 0 | 0 |
| …naming the source commit (top) | 205 (17 without: Google Cloud publishers) | 170 | 78 | 2 |
| PGP signature, top / random | — | — | — | 96% (480/500) / 99% (994/1000) |

## 6. Trust score replaced by a threat coverage matrix — done

**Removed:** the capability/auditable/assurance score, `CATEGORIES`, `scores.csv`, `score_series.csv`,
`charts/scores.svg`, and the "Trust summary" sections in `README.md`, `summary.md` and `layers.md`.

Score before, latest release (assurance range):

| | PyPI | npm | crates.io | RubyGems | Go | Maven | Packagist |
|---|---|---|---|---|---|---|---|
| Top | 45–55% | 53–56% | 8% | 18–49% | 28–33% | 32% | 17% |
| Random | 30–44% | 26–41% | 4% | 11–42% | 33% | 33% | 17% |

**Added:** `src/facts/coverage.ts`, `coverage.md`, `coverage.csv` (one row per mechanism) and
`charts/coverage.svg`, which replaces the trust summary on the overview page.

- **Rows and columns:** the seven ecosystems against entry points A–H.
- **Levels:** `enforced`, `opt-in (maintainer / consumer / registry operator)`, `none`, and `n/a` where the
  entry point does not exist (Go has no accounts or uploads; Go and Packagist have no CI upload).
- **Cell level:** the strongest mechanism; each mechanism keeps its own level in the CSV and on the page.
- **Measured adoption:** per-package mechanisms show top and random shares (trusted publishing, signature,
  provenance, signed source link, registry integrity, RubyGems per-gem MFA).
- **Sources:** every mechanism names the curated fact it rests on (a baseline, policies or Sigstore cell, or
  a cite in the registry policy facts), and the cell's sources are that fact's sources. Nothing in
  `coverage.ts` cites a source of its own.

The cell levels were re-derived with the paper's definition, and *Follow-up* below has the current table.
The two unsourced groups are unchanged:

- **(C) PyPI, npm, crates.io, RubyGems, Maven Central.** Nothing in the curated tables covers CI or
  build-cache poisoning. The registry has no TanStack incident source and no hardened-builder (SLSA build
  level) source.
- **(H) all seven ecosystems.** Nothing covers code run at import or at runtime.

To back them, add sources for: the TanStack provenance incident, SLSA build levels / hardened builders, and a
statement that no client restricts runtime behaviour.

## 7. Scope

The outputs the paper uses are regenerated:

- trusted publishing, publisher signature and provenance (top vs random, current and quarterly);
- how releases were published;
- the registry baseline;
- the Sigstore table;
- the coverage matrix.

PQC, SBOM, withdrawals, advisories and governance are kept and regenerated. Item 1 changes the npm random
advisories and withdrawals as listed above.

## 8. Consistency check: 2026Q3 vs snapshot

Every matrix cell's 2026Q3 value is within 0–1.8 points of the snapshot value, always lower or equal for
publisher-chosen signals:

| Top 500 | 2026Q3 | Snapshot |
|---|---|---|
| npm trusted publishing | 32.4% (162/500) | 34.0% (170/500) |
| PyPI trusted publishing / attestation | ≥ 42.6% (210/493) | ≥ 44.4% (222/500) |
| crates.io trusted publishing | 14.4% (72/500) | 15.8% (79/500) |
| RubyGems trusted publishing | ≥ 21.8% (109/500) | ≥ 22.4% (112/500) |
| Maven signature | 95.4% (477/500) | 95.2% (476/500) |

| Random | 2026Q3 | Snapshot |
|---|---|---|
| npm trusted publishing | 9.9% (94/947) | 11.2% (112/1000) |
| PyPI | ≥ 20.0% (187/933) | ≥ 21.5% (215/1000) |
| crates.io | 6.0% (54/905) | 7.2% (72/1000) |

There is no mismatch. The two measure different releases at different times:

- The Q3 value is the newest stable release on 30 September; the snapshot value is the latest release on
  25 October.
- For npm top, the 8-package gap is exactly 8 packages whose Q3 anchor lacked trusted publishing and whose
  October release has it. No package went the other way.
- Q3 *n* is smaller where packages had no stable release by 30 September, e.g. npm random 947 vs 1000.

All differences are inside the 95% intervals.

## Additions requested during the task

**Opt-in split by actor.**
- `opt-in` names who must act: maintainer, consumer or registry operator. No curated fact needed a registry
  operator, so that value is defined but unused.
- New mechanisms, all already archived, so no new source was needed:
  - npm "Require two-factor authentication and disallow tokens" (maintainer, under A and D): cited from
    `npmTrustedPublishersDocs` in the policies table;
  - pnpm `trustPolicy: no-downgrade` (consumer, under D): "Added in: v10.21.0" cited from `pnpmTrustPolicy`
    in the Sigstore table;
  - `npm audit signatures` (consumer, D and F);
  - Go sumdb (enforced, B and F).
- The `pnpm.io/supply-chain-security` URL from the request is not in the registry. The settings page that is
  archived already backs both claims.

**Trust downgrade signal** (`src/extract/trust.ts`, a transcription of pnpm's `failIfTrustDowngraded`):
- **Rule:** staged publish > trusted publisher (needs provenance too) > provenance > none, compared by publish
  date; a stable release ignores earlier pre-releases.
- **Where it is computed:** only where the cache holds every release's evidence:
  - npm: the packument;
  - PyPI: per-file `provenance` in the Simple API, where an attestation is the trusted-publisher level.
  - RubyGems: computed since the fetch of 2026-11-24, which read attestations for every version since 2024-11-14
    (see *Follow-up*).
- **Storage:** `packages.trust_latest`, `trust_prior` and `trust_prior_version`.
- **Reported in:** `summary.md`, `layers.md` and `packages.csv`. `trust_downgrades.csv` (both folders) lists
  the packages.

| Latest release weaker than an earlier one | Top 500 | Random |
|---|---|---|
| npm | 0% (0/500) [0–1%]; 151 had earlier evidence | 0.8% (8/1000) [0.4–1.6%]; 113 had earlier evidence |
| PyPI | 2.4% (12/500) [1.4–4.1%]; 213 had earlier evidence | 0.8% (8/1000) [0.4–1.6%]; 168 had earlier evidence |

What the downgrades are:
- **PyPI top:** fastapi, typer, fastapi-cli, rich-toolkit, litellm, langchain-core, databricks-sdk,
  watchfiles, fastmcp, …. Their latest files carry no `provenance` in the cache, while earlier releases did.
  I checked fastapi's raw Simple page: 0.115.5 attested, 0.161.0 and 0.162.0 not.
- **Caveat:** on PyPI a missing attestation does not prove trusted publishing was dropped (methodology,
  limitation 15).
- **npm random:** five are provenance → none, two staged publish → weaker, and one trusted publisher → none
  (`kanto-ds`).

## Incidental findings

- **`b9cc68d` changes Maven anchors for tied timestamps.** Today's commit makes `probeAnchorDates` return
  versions in list order. Guava's `33.7.2-jre` and `33.7.2-android` POMs have the same `Last-Modified`, so its
  2026Q3 anchor flipped from `-android` to `-jre`. That changed guava's OSV query, which `fetch` never sent,
  and `extract` failed on it.
  - The committed outputs at `b9cc68d` were built from the 22 November database. That commit's extract
    changes (version fallbacks, the new probe order) had not reached the data; apart from guava they change
    nothing.
  - Rather than drop the top Maven package, `extract` now treats an uncached OSV replay as "OSV not asked"
    (`osv_queried_at` null). That is the documented state, left out of advisory denominators. Guava keeps its
    signals and is not counted in Maven advisories until a re-fetch. There is a new test; the CLI reports the
    count, and it is limitation 16.
- **`rubygemsMfaOptIn` redirects** to `guides.rubygems.org/setting-up-multifactor-authentication/` (see
  `finalUrl` in the manifest). CLAUDE.md says to update the URL and re-archive. That needs a network request,
  so it is left for you. The quote matches the archived redirect target.
- **Stale output files deleted:** `scores.csv`, `score_series.csv`, `charts/scores.svg`, and
  `charts/adoption-{mfa_enforced,source_link,transparency_log}.svg`, in both the top and random folders.

## Files

- **Code:** `src/types.ts` (`MATRIX_SIGNALS`), `src/adapters/{npm,pypi}.ts`, `src/sample/sources.ts`,
  `src/extract/{trust,signals}.ts`, `src/stages/{aggregate,extract,rank,report}.ts`,
  `src/report/{charts,coverage,labels,layers}.ts`, `src/facts/{coverage,index,policies,sigstore}.ts`,
  `src/db/{schema,validation}.ts`, `drizzle/0007_package_status.sql`, `src/cli.ts`.
- **Tests:** `test/{adapters,extract,pipeline}.test.ts`.
- **Docs:** `docs/methodology.md`, `docs/registries.md`, `docs/development.md`, `docs/sources.md`
  (regenerated), `README.md`.
- **Data:** `data/out/20261025-1832Z/` (regenerated).

## Follow-up: paper definition, missing data, source binding

### Coverage matrix, re-derived with the paper's definition

A mechanism counts only if it **prevents** the attack, or lets a client **reject the release before it is
installed**. Mechanisms that exist but do not count stay on the page with the reason ("Does not count: …"),
with their measured shares where they have one. That covers trusted publishing alone, provenance, index
hashes, lockfiles and report-driven takedowns.

- **Levels:** enforced / partial (registry) / opt-in (maintainer | consumer) / none / n/a. `registry
  operator` is gone.
- **Uncertainty:** an `uncertain` flag (`?`) marks cells the sources do not settle; `unsourced` is unchanged.
- **Where:** `src/facts/coverage.ts`, `coverage.md`, `coverage.csv` (now one row per mechanism, counted or
  not) and `charts/coverage.svg`.

Re-derived matrix with your decision on (B) applied; bold cells differ from the paper's placeholder Table II
(`?` = uncertain). 11 cells differ:

| | A | B | C | D | E | F | G | H |
|---|---|---|---|---|---|---|---|---|
| npm | **partial R** (paper: opt-in M) | none | none | opt-in M+C ? | partial R | opt-in C ? | enforced | none |
| PyPI | **partial R** (paper: enforced) | none | none | **none** (paper: opt-in M) | partial R | none | opt-in C | none |
| crates.io | **none ?** (paper: opt-in M) | none | none | **none ?** (paper: opt-in M) | partial R | none | none | none |
| RubyGems | **partial R ?** (paper: opt-in M) | none | none | opt-in M ? | partial R ? | **opt-in M+C** (paper: none) | none | none |
| Go | n/a | none | **n/a** (paper: none) | n/a | enforced | enforced | enforced | none |
| Maven Central | none | none | none | **opt-in C** (paper: none) | enforced | **opt-in C** (paper: none) | enforced | none |
| Packagist | n/a | none | **n/a** (paper: none) | n/a | enforced | none | enforced | none |

Why each of the 11 differs:

1. **npm A: partial R, paper opt-in M.**
   - 2FA is enforced for maintainers of high-impact packages: always on, but only for those packages, and
     tokens that bypass 2FA still publish. That makes it partial (registry).
   - "Require 2FA and disallow tokens" is listed beside it as opt-in (maintainer).
   - Opt-in M is right if the paper does not count a rule that covers only some packages.
2. **PyPI A: partial R, paper enforced.** PyPI's 2FA is asked at web login. An API token, once issued, uploads
   without it, and the definition caps login-only MFA at partial.
3. **PyPI D: none, paper opt-in M.**
   - Trusted publishing does not count while API tokens still work.
   - No curated source documents a PyPI setting that locks tokens out.
   - pip and uv verify no attestations.
4. **crates.io A and D: none (uncertain), paper opt-in M.**
   - Trusted publishing alone does not count.
   - A per-crate `trustpub_only` setting would make both opt-in M, but it appears only in this repo's
     availability notes, with no curated source. Adding one (the crates.io docs or code for `trustpub_only`)
     turns both cells into opt-in M.
5. **RubyGems A: partial R (uncertain), paper opt-in M.**
   - MFA is required of owners of gems above 180M downloads: always on, for some gems.
   - The per-gem `rubygems_mfa_required` is listed as opt-in M (top 24%, random 31% of latest releases).
   - Both are uncertain: at the "UI and gem signin" MFA level a push with an API key needs no one-time code,
     and owners' levels are not public.
6. **RubyGems F: opt-in M+C, paper none.** Legacy X.509 gem signatures are checked before install with
   `gem install -P MediumSecurity`. The maintainer must sign and the consumer opt in, and it is rarely used.
   If the paper ignores this legacy mechanism, the cell is none.
7. **Go C and Packagist C: n/a, paper none.** As instructed, by construction: the registry serves the
   repository content at the tag, so there is no build step or upload to poison. A workflow that pushes tags
   is (B).
8. **Maven Central D and F: opt-in C, paper none.**
    - Every file carries a PGP signature (95% top, 99% random latest releases).
    - Gradle's dependency verification or the pgpverify plugin, configured with the expected keys, fails the
      build before the artifact is used.
    - A stolen Portal token alone does not give the publisher's key, and a mirror cannot forge it.
    - Maven itself does not check, hence opt-in (consumer).

**Go B and Packagist B are none**, as you decided. The checksum database and Packagist's immutable stable
refs stop a published version from being changed later. That is immutability (F), not prevention of tampering
on the forge before the release. Both are listed under (B) as "does not count" with that reason.

Cells that agree with the paper but carry a flag:

- **npm D and F** use `npm audit signatures`, which checks a tree already installed. npm 12 runs no install
  scripts by default, so nothing from the package has run yet, but it is not strictly "before install".
  pnpm's `trustPolicy: no-downgrade` alone keeps D at opt-in C without a flag.
- **RubyGems D** has the MFA-level caveat.
- **RubyGems E:** the source does not say whether a flagged upload is held back.

### Source binding — done, curated

The per-ecosystem kind is in the Sigstore table, `sourceBinding` in `src/facts/sigstore.ts`. It appears on the
site in `sigstore.md` (a column, plus a "Source binding" section with the sources) and in `sigstore.csv`:

| Kind | Ecosystems |
|---|---|
| signed claim | npm, PyPI, RubyGems, Maven Central (optional Sigstore) |
| registry record | crates.io |
| by construction | Go, Packagist |

Each binding cites a passage already archived: `npmProvenanceGa`, `pypiAttestationsGa`, `rubygemsDec2024`,
`mavenSigstoreValidation`, `cratesTrustedPublishingRfc`, `goSupplyChain`, and `packagistAbout` with
`packagistImmutable`. Three are marked uncertain, because the commit part is read from the data, not quoted:

- RubyGems: 315/315 attestation certificates name the commit.
- Maven Central: the commit comes from the bundles' Fulcio source repository digest.
- crates.io: the commit comes from `trustpub_data.sha`.

PyPI notes that Google Cloud publishers' attestations name no repository.

### Merged Sigstore attestation — done at aggregate time

As decided, `sigstore_attestation` and `pgp_signature` are derived when aggregating, and stored signal rows
are untouched; see item 5 for the rule and the numbers. The source-link signal stays stored; the commit binding
is described by the curated source binding above. A test checks that no derived signal is ever written to
`version_signals`.

### Missing data — fetched on 2026-11-24, re-extracted

You ran `rank --fresh` (npm random) and `fetch` (npm, Maven, RubyGems) with `scrape-followup.patch` applied. I
then ran `extract` for those three registries, `aggregate` and `report`, offline. The patch is now part of the
working tree, so the patch file is removed.

**Did it work?**
- **npm re-draw: yes.** 1,000 active packages from 5,769 names checked (same seed and order). 64 placeholder-only
  names were rejected as no package, the original 48 among them, and none is left out any more.
- **Fetch: yes, with one gap.** All 1,500 npm, 1,500 Maven and 1,487 RubyGems packages were fetched.
  - RubyGems has 1,487 because 13 gems are in both samples and are measured once; that is the overlap.
  - 17,373 new responses, all HTTP 200 or 404, with no 429 or 5xx: 1,500 Maven listings, 83 `.jar.asc`
    probes, about 5,400 other Maven probes, 9,927 RubyGems attestation lookups, 94 npm packuments and 353
    OSV queries.
  - **The gap, now closed:** `com.fasterxml.jackson.dataformat:jackson-dataformat-xml` got HTTP 403 for
    `…/2.22.0/jackson-dataformat-xml-2.22.0.pom.sigstore.json`. A 403 is neither retried nor cached.
  - The re-run `fetch --ecosystem maven` on 2026-11-25 sent the missing requests (6 responses; the bundle
    answered 404). After re-extracting, every sampled package is extracted: 3,500/3,500 top, 7,000/7,000
    random, error rate 0%.
- **guava** is asked of OSV again (its new version set), so it counts in the advisories again.

**Headline numbers, latest release (before → after this fetch):**

| | Before | After |
|---|---|---|
| Trusted publishing, top: PyPI / npm / crates.io / RubyGems | 44% / 34% / 16% / 22% | unchanged |
| Trusted publishing, random: PyPI / npm / crates.io / RubyGems | 22% / 11% (105/952) / 7% / 12% | 22% / 11% (112/1000) / 7% / 12% |
| Sigstore attestation, random npm | 13% (122/952) | 13% (128/1000) |
| Maven PGP signature, top / random | 95% (476/500) / 99% (994/1000) | 96% (480/500) / 99% (994/1000) |
| npm random: latest release with a known vulnerability | 3% (25/952) | 3% (26/1000) |
| npm random: malware-report rows / negative hours / placeholder rows | 28 / 0 / 0 | 29 / 0 / 0 |
| Trust downgrades, top: PyPI / npm / RubyGems | 2.4% (12/500) / 0% (0/500) / not measured | 2.4% (12/500) / 0% (0/500) / 1.5% (7/477) |
| Trust downgrades, random: PyPI / npm / RubyGems | 0.8% (8/1000) / 0.8% (8/952) / not measured | 0.8% (8/1000) / 0.8% (8/1000) / 0.3% (3/968) |

RubyGems top downgrades are attestation → none: benchmark, bson, diff-lcs, globalid, mime-types-data, net-http
and prism. Gems whose latest release is unknown or undated (53 of 1,487) are not measured.

**Maven "latest" after the deploy-order fix.** Unsigned top-500 latest releases went from 24 of 500 to 20 of
500. Fixed:
- `commons-collections` now picks 3.2.2, which is signed.
- `xml-apis` 1.4.01 and `persistence-api` 1.0-rev-1 are newer and signed.
- `hibernate-entitymanager` picks 5.3.39.Final, a 2026 backport and signed. That is the deploy-order rule.
- `cdi-api` picks 2.0.SP1, not the draft; still unsigned.
- `commons-httpclient` 3.1 turned out to sign only its jar: the `.jar.asc` probe found it, the only such case.

Limits of the listing, documented in methodology limitation 5:
- `dom4j`, `jstl` and `jackson-core-asl` are unchanged: their directories share one 2005 bulk-import timestamp,
  so ties keep the metadata order.
- Two releases got **older**:
  - `jackson-mapper-asl`: 1.9.11 instead of 1.9.13, because the 1.9.12 and 1.9.13 directories are undated and
    undated directories count as the oldest;
  - `servlet-api`: 2.3 instead of 2.5, because the 2.2 and 2.3 directories carry a later time.

A tighter rule would HEAD the POMs of the few candidates (the listing's last, the metadata's last, the highest
version) and pick the newest `Last-Modified`. That needs a few new requests per affected artifact. Your call;
I have not changed it.

**Gaps found, and whether they were filled:**

| Gap | Size | Filled? |
|---|---|---|
| npm random: 48 placeholder-only names | 48 | yes (re-draw) |
| Maven latest by metadata order | 5 top cases | mostly; see above |
| Maven releases signing only the jar | 1 found (`commons-httpclient` 3.1) | yes |
| RubyGems trust history | 1,487 gems | yes (1,434 measurable) |
| guava's OSV query | 1 | yes |
| `jackson-dataformat-xml` `.pom.sigstore.json` (HTTP 403) | 1 | yes (re-fetched 2026-11-25) |
| `rubygemsMfaOptIn` redirects (re-archive the source) | 1 | no: update its URL, then `bun run sources --only rubygemsMfaOptIn` |
| RubyGems `artifact_signature` unknown (legacy `gem cert`) | 4,647 versions | no: in no API |
| PyPI `identity_publish` unknown (non-attested uploads) | 3,926 | no: only on a bot-challenged page |
| Go `source_link` unknown (no `Origin`) | 222 | no: the proxy's record has none |
| RubyGems `identity_publish` unknown (pre-tracking pushes) | 103 | no |

The methodology now says which responses were fetched after the snapshot's run (Reproducibility): 41 on
22 November 2026, 17,373 on 24 November 2026 (12:33–15:28 UTC) and 6 on 25 November 2026, each with its
own `fetchedAt`.

### Answers to the methodology questions

**3a. Quarterly reconstruction.**

- **Which release:** for each quarter end, the release **most recently published at or before the quarter's
  end**, by publish date, not the highest version (`selectQuarterAnchors`). It is what a default install
  would have resolved then.
- **Dates:**
  - PyPI: the earliest file `upload-time`;
  - npm: `time[v]`;
  - crates.io: `created_at`;
  - RubyGems: the earliest platform build;
  - Go: `.info` `Time`;
  - Maven: the POM's `Last-Modified`;
  - Packagist: `time`.
- **Go and Maven** date only the versions the binary search probes. Their list order is assumed to be
  publish order (semver for Go, `maven-metadata.xml` for Maven), so a backport, or Maven's non-deploy-order
  metadata, can shift an anchor. The prepared patch fixes Maven's order.
- **Pre-releases** are excluded from anchors in every ecosystem (`isSemverPrerelease`, PEP 440,
  `isMavenPrerelease`, Composer stability). npm's `0.0.1-security` placeholders are excluded too.
- **Withdrawn releases** are read with the registry's present-day state, so a later withdrawal applies to
  every quarter:
  - PyPI: a release is excluded when all its files are yanked;
  - crates.io: yanked versions are excluded;
  - RubyGems and npm: yanked or unpublished versions are gone from the API, so they are never seen;
  - Packagist: soft-deleted versions are gone from the API, so they are never seen;
  - npm `deprecate`: deprecated versions stay eligible, because they still install;
  - Go: retracted versions stay eligible (`retract` is read from the latest `go.mod` after selection);
  - Maven: nothing can be withdrawn.

  A version yanked in 2026 therefore never anchors 2024Q1, even though it was the installable release then.
  This is limitation 7 ("present-day metadata").
- **The snapshot's latest** is the registry's own notion (`info.version`, `dist-tags.latest`, …), not an
  anchor. That is why 2026Q3 and the snapshot can differ (item 8).

**3b. Counting.**

- **Where a Sigstore attestation counts** today, per release:
  - **all four registries:** always toward **publisher signature** and **transparency log**;
  - **SLSA provenance:** only when its in-toto predicate is SLSA. On npm that is always, because npm accepts
    only SLSA provenance, so the columns are identical. On PyPI and RubyGems it was 0 in the cache. On Maven it
    counts only via `.jar.build.slsa`, 0 found;
  - **source link:** when the certificate names a commit (PyPI, RubyGems, Maven) or the statement is SLSA
    (npm);
  - **trusted publishing:** on PyPI and RubyGems as well, since both accept attestations only from trusted
    publishing.

  So it counts toward signature *and* provenance only when the predicate is SLSA, and the matrix groups
  columns read from one mechanism.
- **PyPI trusted publishing:** `identity_publish` is `true` when any file of the release has a PEP 740
  `provenance`, otherwise `unknown`, never `false`. The share is a lower bound.
- **Cached attestations** (latest and quarter anchors, both samples):

  | | PyPI | RubyGems |
  |---|---|---|
  | Releases with an attestation (read) | 1,268 | 315 |
  | Predicate `https://docs.pypi.org/attestations/publish/v1` | 1,268 | 0 |
  | Predicate SLSA provenance (any version) | 0 | 0 |
  | Bare message signature (no in-toto statement) | 0 | 315 |
  | Certificate names the source commit (Fulcio Source Repository Digest) | 1,210 (GitHub 1,209, GitLab 1) | 315 |
  | Certificate without a commit | 58 (all Google Cloud publishers) | 0 |

  For PyPI, the provenance object of one attested file per release is read.
- **Latest releases** (top / random):
  - PyPI: 222 / 215 attested, 0 / 0 SLSA, 205 / 215 with a commit;
  - RubyGems: 78 / 55 attested, 0 / 0 SLSA, 78 / 55 with a commit;
  - npm: 170 / 122 attested, all SLSA by npm's rule; the certificate is not read, because the bundle at
    `dist.attestations.url` is not fetched;
  - Maven: 2 / 0 Sigstore bundles, both with a commit.

## Paper dimensions

The pipeline, report, charts and docs now measure the paper's fixed dimensions. Everything below is regenerated
from the cache plus one new fetch (26 November 2026). All of it is uncommitted. The same numbers, with intervals,
are on one page, `data/out/20261025-1832Z/paper.md`. The pgfplots tables are in `data/out/20261025-1832Z/paper/`.
`bun test`: 286 pass, 0 fail. `bun run typecheck`: clean.

### What changed

- **Matrix columns.** `MATRIX_SIGNALS` is now trusted publishing, *Signed* and *Source named*.
  - The label "Identity-bound publish" is "Trusted publishing" everywhere.
  - The publishing-credential view is that field read the other way round (`publish-auth.svg`, summary). It
    no longer names credential kinds, and it no longer claims to tell a token from a session, or a long-lived
    credential from an expiring one.
  - Sigstore attestation, PGP signature and registry integrity stay in `aggregate.json` and `signals.csv` but
    are no longer matrix columns. Registry integrity is reported under (F).
- **Claim ladder** (`claimLevel` in `src/stages/derived.ts`): none < signed < source named, or unknown.
  - Repository, commit and workflow are read from the Fulcio certificate (PyPI, RubyGems, Maven) or from npm's
    SLSA statement.
  - They are stored apart: new columns `package_versions.claim_repository`, `claim_commit`, `claim_workflow`
    and `claim_read` (migration `0008_paper_dimensions`, additive). They are exported per release in
    `claims.csv`.
- **Trust ladder** (`src/extract/trust.ts`): none < signed < source named < trusted publisher (unsigned,
  crates.io only) < trusted publisher with source named < staged publish.
  - Comparison is by publish date. A stable release's history leaves out pre-releases, withdrawn releases,
    and releases after the snapshot instant (the latest itself always counts).
  - The old levels (`provenance`, `trusted_publisher`) are replaced on re-extract; no stored signal was
    dropped.
- **Maven "latest" (item 4).** Three candidates are dated by their POM's `Last-Modified`: the last stable
  version in deploy order, the last in metadata order, and the highest version. The newest wins.
- **Token lockout.** New governance row `token_lockout`.
  - crates.io's per-crate `trustpub_only` is stored as `packages.token_lockout`.
  - It is cited from `cratesUpdate202601` ("Trusted Publishing Only Mode") and `cratesDumpColumns`.
- **Launch dates.** `src/facts/launches.ts`, each date quoted from its announcement. One new source is
  archived: `rubygemsTrustedPublishingLaunch`.
- **Coverage matrix.**
  - `npm audit signatures` no longer counts, under (D) or (F). npm's registry signatures are listed under (F)
    as not counting, so npm (F) is **none**. npm (D) stays **opt-in M+C**: disallow tokens, and pnpm's
    no-downgrade.
  - crates.io (A) and (D) become **opt-in M**, measured by `trustpub_only`. They are flagged uncertain: the
    source does not say whether an API token can turn the mode off again.
  - `coverage.csv` now has separate `cell_uncertain`, `cell_uncertain_reason` and `cell_unsourced` columns.
- **Docs.** `docs/methodology.md` has a new *Census dimensions* section and *Eligible releases*. It also
  rewrites the quarter-anchor rule, *Trust downgrades*, the coverage rules, *Publishing credential*,
  limitations 1, 5, 8 and 15, and *Reproducibility*. `docs/registries.md` and `docs/development.md` are
  updated too.

### New fetch (26 November 2026, 08:51–09:16 UTC)

The run was `bun run cli fetch --snapshot 20261025-1832Z --ecosystem maven,npm,pypi`: 5,026 new responses,
0 retries, 0 errors, every package fetched.

| Responses | Count | What for |
|---|---:|---|
| npm `/-/npm/v1/attestations/{p}@{v}` | 951 | the SLSA statement of every kept attested release (repository, commit, workflow) |
| PyPI provenance objects | 4,062 | every attested release in the trust history, placed by its own certificate |
| Maven POM HEADs, probes and OSV | 8 + 4 + 1 | "latest" candidates; the probes of the releases the rule chose |

The manifest now has 128,116 entries, sha256 `cffee338a5ed676f5d22524914c041a87d06c4c191c97aaf44ee0694600002c8`
(`requests.json`). Responses were fetched 2026-10-25T18:32Z to 2026-10-28 (the snapshot run), on 22, 24 and
25 November 2026, and on 2026-11-26 08:51–09:16 UTC.

### 1–2. Trusted publishing and signed claim strength (latest release)

| | Trusted publishing, top / random | Signed, top / random | Source named, top / random |
|---|---|---|---|
| PyPI | ≥ 44% (222/500) / ≥ 22% (215/1000) | 44% (222/500) / 22% (215/1000) | 41% (205/500) / 22% (215/1000) |
| npm | 34% (170/500) / 11% (112/1000) | 34% (170/500) / 13% (128/1000) | 34% (170/500) / 13% (128/1000) |
| crates.io | 16% (79/500) / 7% (72/1000) | no mechanism | no mechanism |
| RubyGems | ≥ 22% (112/500) / ≥ 12% (115/1000) | ≥ 16% (78/500) / ≥ 6% (55/1000) | ≥ 16% (78/500) / ≥ 6% (55/1000) |
| Maven Central | no mechanism | 96% (481/500) / 99% (994/1000) | 0.4% (2/500) / 0% (0/1000) |
| Go, Packagist | n/a (forge account publishes) | no mechanism | no mechanism |

- **PyPI and RubyGems trusted publishing are lower bounds.** An upload without an attestation is unknown
  (PyPI 278/500 top; RubyGems' pre-tracking pushes).
- **RubyGems without an attestation is *unknown* on the claim ladder,** not none: legacy gem-cert signatures
  are not exposed. 84% of top and 95% of random are unknown.
- **Maven's "signed" is the PGP `.asc`: present, not verified.**

**Is the split enough?** The table counts readable claims, latest releases (top / random), with latest +
anchors in brackets.

| | Claims | Repo + commit | Repo, no commit | Commit, no workflow | Neither (signed, names no source) |
|---|---:|---:|---:|---:|---:|
| PyPI | 222 / 215 (904 / 371) | 205 / 215 (846 / 371) | 0 | 0 | 17 / 0 (58 / 0) — all Google Cloud publishers |
| npm | 170 / 128 (694 / 257) | 170 / 128 (694 / 257) | 0 | 0 | 0 |
| RubyGems | 78 / 55 (230 / 92) | 78 / 55 (230 / 92) | 0 | 0 | 0 |
| Maven Central | 2 / 0 (9 / 0) | 2 / 0 (9 / 0) | 0 | 0 | 0 |

- **No claim names a repository without a commit, or a commit without a workflow,** in any ecosystem or
  sample. Two levels are enough for this data.
- **Signed-but-no-source attestations:** PyPI 17 top latest (58 across stored releases), all Google Cloud
  publishers; none elsewhere.
- **Releases at the signed level of any kind** (latest): PyPI 17 top / 0 random, Maven 479 / 994 (PGP).
- **Unreadable claims:** 0.

### 3. Trust downgrade

| | History | Top | Random | Transitions |
|---|---|---|---|---|
| npm | every release | 0% (0/500), 151 with earlier evidence | 0.8% (8/1000), 113 | random: source named → none 5, TP+source → none 1, staged → none 1, staged → source named 1 |
| PyPI | every release | 2.4% (12/500), 213 | 0.6% (6/1000), 165 | all TP+source → none (lost the attestation) |
| RubyGems | every release since 2024-11-14 | 1.4% (7/500), 66 | 0.3% (3/1000), 40 | all TP+source → none (lost the attestation) |
| crates.io | every release | 0.4% (2/500), 63 | 0.3% (3/1000), 65 | trusted publisher (unsigned) → none |
| Maven Central | stored releases only (lower bound) | ≥ 0% (0/500), 361 | ≥ 0% (0/1000), 618 | – |

- **Go and Packagist are left out:** one level only (no signature and no publisher identity).
- **npm top latest levels:** 325 none, 1 source named, 134 trusted publisher + source, 40 staged publish.
- **Two choices were made here:**
  - PyPI and RubyGems histories now leave out releases yanked or published after the snapshot. The latest is
    kept, so n is the full sample.
  - On PyPI a Google Cloud attestation ranks "signed", below trusted publisher + source.

### 4. Eligible-release denominators (latest published on or after launch)

| | Mechanism | Launch | All, top / random | Eligible, top / random |
|---|---|---|---|---|
| npm | trusted publishing | 2025-07-31 | 34% / 11% | 56% (170/303) / 21% (112/541) |
| npm | signed = source named | 2023-09-26 | 34% / 13% | 44% (170/386) / 13% (128/997) |
| PyPI | trusted publishing (seen via attestations) | 2024-11-14 | ≥ 44% / ≥ 22% | ≥ 49% (221/452) / ≥ 26% (215/819) |
| PyPI | signed | 2024-11-14 | 44% / 22% | 49% (221/452) / 26% (215/819) |
| PyPI | source named | 2024-11-14 | 41% / 22% | 45% (204/452) / 26% (215/819) |
| crates.io | trusted publishing | 2025-07-11 | 16% / 7% | 20% (79/403) / 9% (72/808) |
| crates.io | token lockout | 2026-01-21 | 15% / 4% | 22% (77/346) / 5% (34/702) |
| RubyGems | trusted publishing | 2023-12-14 | ≥ 22% / ≥ 12% | 29% (112/386) / 12% (115/971) |
| RubyGems | signed = source named | 2024-12 | ≥ 16% / ≥ 6% | ≥ 22% (78/354) / ≥ 7% (55/814) |
| Maven Central | signed (PGP) | always | 96% / 99% | same |
| Maven Central | source named | 2025-01-28 | 0.4% / 0% | 0.6% (2/346) / 0% (0/823) |

- **Sources for the launch dates:** `npmTrustedPublishingGa`, `npmProvenanceGa`, `pypiAttestationsGa` (PyPI's
  trusted publishing launched 2023-04-20, but it is visible only through attestations), `cratesUpdate202507`,
  `cratesUpdate202601`, `rubygemsTrustedPublishingLaunch` (new), `rubygemsDec2024` (the post gives the month,
  not the day) and `mavenSigstoreValidation`.
- **Eligible RubyGems trusted publishing has no unknowns,** because the unknown pushes predate tracking, so it
  carries no ≥.

### 5. Activity: no release in the 36 months before the snapshot

| | Top | Random |
|---|---|---|
| PyPI | 5% (25/500) | 0.2% |
| npm | 23% (113/500) | 0.2% |
| crates.io | 7% (34/500) | 0.1% |
| RubyGems | 22% (110/500) | 0.3% |
| Go | 40% (202/500) | 0.4% (4/1000, 1 undated) |
| Maven Central | 26% (132/500) | 0.2% |
| Packagist | 7% (34/500) | 0.2% |

- **Earlier figures:** Go 41%, Maven 26%. Go is now 40% with the newest stored release.
- **Go random:** 0.4% (4/1000) after the Go random sample was re-drawn on 26 November 2026. Before the
  re-draw it read 25% (247/1000), because the draw dated activity by the proxy's first fetch (limitation 12)
  while this share uses `.info` `Time`.

### 6. Adoption over time (top, 2024Q1 → 2026Q3 → latest)

| | Trusted publishing | Signed | Source named |
|---|---|---|---|
| PyPI | 0 → ≥ 43% → ≥ 44% | 0 → 43% → 44% | 0 → 39% → 41% |
| npm | 0 → 32% → 34% | 5% → 32% → 34% | 5% → 32% → 34% |
| crates.io | 0 → 14% → 16% | – | – |
| RubyGems | ≥ 1% → ≥ 22% → ≥ 22% | ≥ 0 → ≥ 16% → ≥ 16% | ≥ 0 → ≥ 16% → ≥ 16% |
| Maven Central | – | 95% → 96% → 96% | 0 → 0 → 0.4% |

- **Random (2024Q1 → 2026Q3):**
  - PyPI 0 → 20%; npm trusted publishing 0 → 10%, signed 2% → 12%; crates.io 0 → 6%; RubyGems 0 → 10% (trusted
    publishing) and 0 → 5% (signed).
  - Maven signed 98% → 99%.
- **Per-quarter CSVs:** `paper/adoption_over_time_<signal>_<sample>.csv`.
- **The quarter rule, as `docs/methodology.md` now states it:** the newest stable release, by publish date,
  published at or before the quarter's end, among releases the registry still lists today. Yanked releases
  are excluded. Go and Maven use a binary search over the version list.

### 7–9. Token lockout, MFA, registry integrity

| Registry | Token lockout | Source |
|---|---|---|
| npm | yes, opt-in per package ("Require 2FA and disallow tokens"); not in any public response, so not measured | `npmTrustedPublishersDocs` |
| crates.io | yes, opt-in per crate (Trusted Publishing Only mode, since 2026-01) | `cratesUpdate202601`, `cratesDumpColumns` |
| PyPI | no (uncertain: TP "complements" API tokens; no lockout documented, an absence cannot be quoted) | `pypiTrustedPublishersDocs` |
| RubyGems | no (uncertain: no lockout documented) | `rubygemsTrustedPublishing` |
| Maven Central | no (no trusted publishing) | `mavenPortalApi` |
| Go, Packagist | n/a | — |

- **crates.io `trustpub_only` (current setting):** top 15% (77/500), random 4% (35/1000).
- **RubyGems `rubygems_mfa_required`** (latest release, footnote data): top 24% (121/500), random 31%
  (310/1000).
- **Registry integrity:** npm registry signatures do not count under (F), since only `npm audit signatures`
  checks them, after install. Go's checksum database is enforced (F).

### 10. Coverage matrix (paper definition)

| | A | B | C | D | E | F | G | H |
|---|---|---|---|---|---|---|---|---|
| PyPI | partial R | none | none † | none | partial R | none | opt-in C | none † |
| npm | partial R | none | none † | opt-in M+C | partial R | **none** | enforced | none † |
| crates.io | **opt-in M ?** | none | none † | **opt-in M ?** | partial R | none | none | none † |
| RubyGems | partial R ? | none | none † | opt-in M ? | partial R ? | opt-in M+C | none | none † |
| Go | n/a | none | n/a | n/a | enforced | enforced | enforced | none † |
| Maven Central | none | none | none † | opt-in C | enforced | opt-in C | enforced | none † |
| Packagist | n/a | none | n/a | n/a | enforced | none | enforced | none † |

`?` means uncertain (a source exists but does not settle the cell); `†` means unsourced (no curated source).
Bold cells changed in this round.

### Maven "latest" after the POM-date rule

- **Changed in the top 500:**
  - `servlet-api` 2.3 → 2.5 (unsigned);
  - `jackson-mapper-asl` 1.9.11 → 1.9.13 (signed), which moves PGP top from 480 to 481 of 500;
  - `jstl` 1.0.3 → 1.1.2 (its 1.2 POM carries an older time).
- **Unchanged:** `dom4j` 20040902.021138 and `jackson-core-asl` 1.9.11. Their POMs share a bulk-import time
  or are older.
- **The 19 unsigned top latest releases:** 13 date from 2005–2012, and 6 are recent Red Hat or Java EE
  artifacts.

### Not done, and why

- **PyPI and RubyGems token lockout are not verified against live pages.** This worker may not start
  subagents, so no web research was possible. The "no" rests on archived docs that document none, and is
  flagged uncertain. To settle it, read `docs.pypi.org/trusted-publishers/security-model/` and the RubyGems
  blog/guides, and add a source if a lockout exists.
- **npm's per-package "disallow tokens" is not measured.** It is in no public response.
- **npm's trust history counts provenance as "source named" from the packument alone.** It was confirmed on
  all 951 kept attested releases: every SLSA statement names repository and commit. Older history releases are
  not fetched.
- **Maven's downgrade is a lower bound.** Only stored releases are probed. A full history would need about
  three requests per version.
- **Three legacy Maven artifacts still get an old "latest"** (`dom4j`, `jackson-core-asl`, `jstl`): their POM
  times do not order them.
- **`rubygemsMfaOptIn` still redirects** (from the earlier round). Update its URL, then run
  `bun run sources --only rubygemsMfaOptIn`.
