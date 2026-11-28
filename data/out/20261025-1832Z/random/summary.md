# Run summary — snapshot 20261025-1832Z, random active packages

As of 2026-10-25T18:32:16.601Z · generated 2026-11-26T10:29:41.795Z

**7000/7000 packages extracted · error rate 0.0%** (within the < 5% target)

## Coverage

| Ecosystem | Ranked by | Sampled | No package | Fetched | Fetch errors | Extracted | Extract errors |
|---|---|---:|---:|---:|---:|---:|---:|
| PyPI | random | 1000 | 0 | 1000 | 0 | 1000 | 0 |
| npm | random | 1000 | 0 | 1000 | 0 | 1000 | 0 |
| crates.io | random | 1000 | 0 | 1000 | 0 | 1000 | 0 |
| RubyGems | random | 1000 | 0 | 1000 | 0 | 1000 | 0 |
| Go | random | 1000 | 0 | 1000 | 0 | 1000 | 0 |
| Maven Central | random | 1000 | 0 | 1000 | 0 | 1000 | 0 |
| Packagist | random | 1000 | 0 | 1000 | 0 | 1000 | 0 |

### Publishing credential of the latest releases (snapshot 20261025-1832Z)

The trusted-publishing field read the other way round, not a separate signal.

| Platform | Trusted publisher | Account credential | Unknown | Account credential means |
|---|---:|---:|---:|---|
| **PyPI** | ≥ 22% (215) | 0% (0) | 79% (785) | account credential (API token); not distinguishable from trusted publishing without an attestation |
| **npm** | 11% (112) | 89% (888) | 0% (0) | account credential (which kind is not shown) |
| **crates.io** | 7% (72) | 93% (928) | 0% (0) | account credential (API token) |
| **RubyGems** | ≥ 12% (115) | 88% (878) | 1% (7) | account credential (user API key) |
| **Go** | – | – | – | not applicable: the forge account publishes (VCS tags) |
| **Maven Central** | 0% (0) | 100% (1000) | 0% (0) | account credential (Portal user token); no trusted publishing exists |
| **Packagist** | – | – | – | not applicable: the forge account publishes (VCS tags) |

No response shows whether an account credential was a token or a login session, or whether it was long-lived or
expiring, so the census does not tell them apart. PyPI and RubyGems uploads without an attestation are unknown, so
their trusted-publisher cells are lower bounds.

### Trust downgrades of the latest release (snapshot 20261025-1832Z)

| Platform | History | Latest release weaker than an earlier one | Packages with earlier trust evidence | Transitions |
|---|---|---:|---:|---|
| **PyPI** | all releases | 1% (6/1000) [0–1%] | 165 | trusted publisher + source named → none: 6 |
| **npm** | all releases | 1% (8/1000) [0–2%] | 113 | trusted publisher + source named → none: 1; staged publish → none: 1; source named → none: 5; staged publish → source named: 1 |
| **crates.io** | all releases | 0% (3/1000) [0–1%] | 65 | trusted publisher (unsigned) → none: 3 |
| **RubyGems** | all releases | 0% (3/1000) [0–1%] | 40 | trusted publisher + source named → none: 3 |
| **Maven Central** | stored releases | ≥ 0% (0/1000) [0–0%] | 618 | – |

The ladder: none < signed < source named < trusted publisher with source named < staged publish, compared by publish
date; for a stable release, pre-releases are left out of its history. npm's levels are pnpm's `trustPolicy:
no-downgrade`. crates.io's trusted publishing is an unsigned registry record, its own level above none. On PyPI and
RubyGems a downgrade means the attestation was lost. Maven's history is its stored quarter anchors only (a lower bound).
Left out, one level only: Go (one level only: modules carry no signature and no publisher identity (the checksum database records every version alike)); Packagist (one level only: nothing is signed and nothing is uploaded).
The packages are in `trust_downgrades.csv`.

### Registry baseline (default toolchain, verified 2026-10-14)

| | Immutable versions | Install checks hash | Lockfile pins hashes | Client checks signature | Scoped, expiring tokens | No code at install |
|---|---|---|---|---|---|---|
| **PyPI** | ✓ yes (since 2026-07) | ✓ yes | ◐ partial | ✗ no | ◐ partial | ◐ partial |
| **npm** | ✓ yes | ✓ yes | ✓ yes | ✗ no | ✓ yes (since 2025-11) | ✓ yes (since 2026-07) |
| **crates.io** | ✓ yes | ✓ yes | ✓ yes | ✗ no | ✓ yes | ✗ no |
| **RubyGems** | ✓ yes | ✓ yes | ◐ partial | ✗ no | ✓ yes | ◐ partial |
| **Go** | ✓ yes | ✓ yes | ✓ yes | ✓ yes | – n/a | ✓ yes |
| **Maven Central** | ✓ yes | ◐ partial | ✗ no | ✗ no | ◐ partial | ◐ partial |
| **Packagist** | ✓ yes (since 2026-07) | ✗ no | ◐ partial | ✗ no | – n/a | ✓ yes |

What each column asks:

- **Immutable versions**: Once published, can a version's files never be replaced or added to?
- **Install checks hash**: Does the default client check each download against the registry's hash?
- **Lockfile pins hashes**: Does the default lockfile record artifact hashes, so later installs get identical bytes?
- **Client checks signature**: Does the default client check a signature or transparency log, so a compromised registry or mirror is detected?
- **Scoped, expiring tokens**: Can publish credentials be limited to specific packages and made to expire?
- **No code at install**: Does installing or building leave dependency code unexecuted by default?

Protections against tampering and bad releases, complementing the per-release signals, which measure whether
an outsider can verify who published a release and from what source. These describe ecosystem defaults, not the
sampled packages. *since* marks a value that changed recently, so the backfill quarters predate it. The threat
coverage matrix maps them to the attacker entry points they address.

### Registry governance and containment (verified 2026-10-21)

| | MFA required | Token lockout | Owned namespaces | Confusable names blocked | Uploads scanned | Withdraw, keep lockfiles | Deletion restricted | Client acts on advisories |
|---|---|---|---|---|---|---|---|---|
| **PyPI** | ✓ yes (since 2024-01) | ✗ no | ✗ no | ◐ partial | ◐ partial | ✓ yes | ✗ no | ✗ no |
| **npm** | ◐ partial (since 2022-11) | ✓ yes | ◐ partial | ◐ partial | ◐ partial | ◐ partial | ✓ yes | ◐ partial |
| **crates.io** | ✗ no | ✓ yes (since 2026-01) | ✗ no | ◐ partial | ◐ partial | ✓ yes | ✓ yes | ✗ no |
| **RubyGems** | ◐ partial (since 2022-08) | ✗ no | ✗ no | ◐ partial | ✓ yes | ✗ no | ✗ no | ✗ no |
| **Go** | – n/a | – n/a | ✓ yes | – n/a | ✗ no | ✓ yes | ✓ yes | ✗ no |
| **Maven Central** | ✗ no | ✗ no | ✓ yes | – n/a | ✗ no | ✗ no | ✓ yes | ✗ no |
| **Packagist** | ✗ no | – n/a | ✓ yes | ◐ partial | ✓ yes (since 2026-03) | ◐ partial (since 2026-07) | ◐ partial (since 2026-07) | ✓ yes |

What each column asks:

- **MFA required** (accounts): Must the accounts that can publish use a second factor, by registry rule rather than the owner's choice?
- **Token lockout** (accounts): Can a package's owners lock out account tokens, so that only trusted publishing can publish it?
- **Owned namespaces** (governance): Can a publisher own a name prefix that nobody else can publish into?
- **Confusable names blocked** (governance): Does registration reject a name confusable with an existing package?
- **Uploads scanned** (governance): Are new uploads analysed for malware automatically, by the registry or a feed it acts on?
- **Withdraw, keep lockfiles** (containment): Can a version be withdrawn from new resolution while existing lockfiles still install it (yank)?
- **Deletion restricted** (containment): Are authors prevented from deleting a published version after the fact?
- **Client acts on advisories** (containment): Does the default client warn about or block known-vulnerable versions without extra tools?

RubyGems only: 31% (310/1000) [28–34%] of the sampled latest releases (random active packages) set
`metadata.rubygems_mfa_required`, so they and later versions can be pushed only by an owner with MFA. No other
registry shows an MFA requirement per release, so this is not compared across registries.

### Withdrawn versions since 2024-04-01 (snapshot 20261025-1832Z)

| Platform | Mechanism | Packages withdrawing ≥ 1 version | Withdrawn versions | Why no data |
|---|---|---:|---:|---|
| **PyPI** | yanked | 2% (21/1000) | 1% (46/9145) | |
| **npm** | unpublished | 3% (30/1000) | <1% (83/16910) | |
| **npm** | deprecated (still installs) | 3% (32/1000) | 2% (292/16910) | |
| **crates.io** | yanked | 8% (78/1000) | 2% (232/9736) | |
| **RubyGems** | – | – | – | yanked versions vanish from every API, so yanks cannot be counted |
| **Go** | retracted (all time) | 1% (11/985) | 53 | |
| **Maven Central** | – | – | – | nothing can be withdrawn |
| **Packagist** | – | – | – | soft-deleted versions are not in the public API |

Counted over versions published in the window; Go's retractions are undated and counted over each module's
history. Per-package rows, with the version numbers, are in `withdrawals.csv`.

### Known advisories (OSV, queried 2026-10-27; snapshot 20261025-1832Z)

| Platform | Latest release: with a known vulnerability | Vulnerabilities | Malware reports | Release installed at the end of 2024Q1: known then → now |
|---|---:|---:|---:|---:|
| **PyPI** | 0% (1/1000) | 2 | 0 | 0% → 0% (n=238) |
| **npm** | 3% (26/1000) | 26 | 26 | 0% → 0% (n=200) |
| **crates.io** | 0% (2/1000) | 2 | 0 | 0% → 1% (n=167) |
| **RubyGems** | 0% (0/1000) | 0 | 0 | 0% → 1% (n=475) |
| **Go** | 0% (0/1000) | 0 | 0 | 0% → 0% (n=434) |
| **Maven Central** | 0% (0/1000) | 0 | 0 | 0% → 1% (n=350) |
| **Packagist** | 0% (0/1000) | 0 | 0 | 0% → 0% (n=457) |

A vulnerability listed by several databases (GHSA, PYSEC, RUSTSEC, GO, …) counts once, and counts as known from
its first publication in any of them. The last column is about a different, older release of each package: the one
a default install chose at the end of 2024Q1, with the share that had a published advisory by then, and by the snapshot.
A low share for the latest release beside a high one for the older release means the vulnerabilities were found later
and fixed in newer releases.

#### Malware reports

| Platform | Package | Version | Report | Released | Reported | Hours | Withdrawn |
|---|---|---|---|---|---|---:|---|
| npm | @miptaa02/fasak | 1.1.4 | MAL-2025-150613 | 2024-05-06T04:09:24.567Z | 2025-11-12T16:47:05.000Z | 13332.6 | no |
| npm | aibopna-mobile-arifaui | 1.0.0 | MAL-2025-151945 | 2024-05-24T15:41:00.804Z | 2025-11-12T16:47:05.000Z | 12889.1 | no |
| npm | aibuna-mobiule-amzaueiua | 1.0.0 | MAL-2025-151986 | 2024-05-24T15:27:44.666Z | 2025-11-12T16:47:05.000Z | 12889.3 | no |
| npm | byte-log-float-cold-analyze | 1.2.4 | MAL-2025-185956 | 2024-07-12T14:43:18.003Z | 2025-11-13T03:23:14.000Z | 11724.7 | no |
| npm | charon-gridsome-element-ui-meteor | 1.2.3 | MAL-2025-140721 | 2024-06-17T15:41:53.757Z | 2025-11-12T04:29:11.000Z | 12300.8 | no |
| npm | eka-keripik100-miaww | 1.2.2 | MAL-2025-84862 | 2024-05-07T13:52:21.530Z | 2025-11-11T04:25:34.000Z | 13262.6 | no |
| npm | erwin-ragi45-breki | 4.2.1 | MAL-2025-72803 | 2024-05-08T16:59:51.196Z | 2025-11-11T02:29:13.000Z | 13233.5 | no |
| npm | flights-ilutg-zilsdsdfsgauma | 1.1.2 | MAL-2025-181948 | 2024-05-26T07:15:47.405Z | 2025-11-12T22:25:03.000Z | 12855.2 | no |
| npm | fusion-jwt-eclipse-bunyan | 1.2.3 | MAL-2025-142738 | 2024-06-17T15:32:30.946Z | 2025-11-12T04:29:11.000Z | 12300.9 | no |
| npm | hereis-maniac-tanbu | 1.1.2 | MAL-2025-172368 | 2024-05-25T11:37:29.517Z | 2025-11-12T18:09:08.000Z | 12870.5 | no |
| npm | kapvino-socvni-famabapvcavnvai | 1.0.0 | MAL-2025-175239 | 2024-05-18T01:33:15.071Z | 2025-11-12T19:18:14.000Z | 13049.7 | no |
| npm | kuroichi12-men-spell | 1.0.0 | MAL-2025-157924 | 2024-05-05T22:00:35.701Z | 2025-11-12T16:47:05.000Z | 13338.8 | no |
| npm | lintang-tea49 | 1.0.0 | MAL-2025-158209 | 2024-05-20T15:42:47.951Z | 2025-11-12T16:47:05.000Z | 12985.1 | no |
| npm | mahnud-nofty-gosfga | 1.0.0 | MAL-2025-159097 | 2024-05-22T11:48:26.431Z | 2025-11-12T16:47:05.000Z | 12941.0 | no |
| npm | manadsi-sdada-mivafida | 1.0.0 | MAL-2025-159410 | 2024-05-16T10:07:50.675Z | 2025-11-12T16:47:05.000Z | 13086.7 | no |
| npm | managerial_raven_amber-5 | 3.1.4 | MAL-2025-112078 | 2024-05-21T18:35:52.096Z | 2025-11-11T07:47:12.000Z | 12925.2 | no |
| npm | mui-uglify-js-ophiuchus-cluster | 1.2.3 | MAL-2025-145214 | 2024-06-23T21:01:47.783Z | 2025-11-12T04:29:11.000Z | 12151.5 | no |
| npm | nadia-saguer61-miaww | 2.1.3 | MAL-2025-115923 | 2024-05-17T03:29:34.891Z | 2025-11-11T15:19:32.000Z | 13043.8 | no |
| npm | nokire-sekiya47 | 1.0.0 | MAL-2025-163437 | 2024-05-20T10:18:02.408Z | 2025-11-12T16:47:05.000Z | 12990.5 | no |
| npm | pitra-60 | 1.0.0 | MAL-2025-164333 | 2024-05-18T23:30:45.546Z | 2025-11-12T16:47:05.000Z | 13025.3 | no |
| npm | protractor-hyperion-soap-halley | 1.2.3 | MAL-2025-146687 | 2024-06-18T19:29:02.460Z | 2025-11-12T04:29:11.000Z | 12273.0 | no |
| npm | silly_dinosaur_z3n | 2.2.3 | MAL-2025-117041 | 2024-07-09T03:21:21.250Z | 2025-11-11T15:19:32.000Z | 11772.0 | no |
| npm | sunderlan-uylud-vamkanaunin | 1.1.10 | MAL-2025-166461 | 2024-06-08T22:48:51.985Z | 2025-11-12T16:47:05.000Z | 12522.0 | no |
| npm | teagood-namakai37 | 1.0.0 | MAL-2025-167691 | 2024-05-22T15:40:40.651Z | 2025-11-12T16:47:05.000Z | 12937.1 | no |
| npm | vuetify-thermochronology-csv-cryovolcano | 1.2.3 | MAL-2025-190201 | 2024-07-09T16:55:53.905Z | 2025-11-13T03:23:14.000Z | 11794.5 | no |
| npm | webpack-prettier-stylelint-indus-version | 1.2.3 | MAL-2025-149404 | 2024-06-21T14:40:26.055Z | 2025-11-12T04:29:11.000Z | 12205.8 | no |

Withdrawn versions with a malware report:

| Platform | Mechanism | Withdrawn versions | With a malware report |
|---|---|---:|---:|
| PyPI | yanked | 46 | 0 |
| npm | unpublished | 83 | 0 |
| npm | deprecated (still installs) | 292 | 0 |
| crates.io | yanked | 232 | 0 |
| Go | retracted (all time) | 53 | 0 |

#### Which databases list them, and how late

| Platform | Database | Vulnerabilities listed | Published first | Median days behind the first |
|---|---|---:|---:|---:|
| PyPI | GHSA | 2 | 2 | – |
| PyPI | PYSEC | 2 | 0 | 43 |
| npm | MAL | 26 | 26 | – |
| crates.io | GHSA | 3 | 1 | 2 |
| crates.io | RUSTSEC | 3 | 3 | – |
| RubyGems | GHSA | 5 | 5 | – |
| Go | GHSA | 1 | 1 | – |
| Go | GO | 1 | 0 | 28 |
| Maven Central | GHSA | 4 | 4 | – |

Over the vulnerabilities affecting any sampled or withdrawn version. A database whose record carries the earliest
`published` time counts as first (ties count for each); the median is over the vulnerabilities it listed later.

### Sigstore across registries (verified 2026-10-14)

4 of 7 registries accept Sigstore bundles (npm, PyPI, RubyGems, Maven Central), all logged in the
public Rekor instance. In the adoption matrix each bundle counts as a publisher signature (the share below is the
per-release transparency-log signal, which on these four registries is the bundle itself).

| | Sigstore | Since | Latest releases with a bundle | Registry verifies on upload | Best install client | Source binding | Nearest equivalent |
|---|---|---|---:|---|---|---|---|
| **PyPI** | ✓ yes | 2024-11 | 22% (215/1000) | yes | no (pip 26) | signed claim (?) | None left: PGP signature uploads were removed in 2023. |
| **npm** | ✓ yes | 2023-04 | 13% (128/1000) | yes | opt-in (npm 12) | signed claim | Registry-applied ECDSA signatures on every tarball (dist.signatures), also checked only by `npm audit signatures`. |
| **crates.io** | ✗ no | – | – | n/a | n/a | registry record (?) | None deployed. A TUF signing experiment exists; trusted publishing records the commit from the CI's OIDC token, but nothing is signed for consumers. |
| **RubyGems** | ✓ yes | 2024-12 | 6% (55/1000) | yes | no (gem / Bundler 4) | signed claim (?) | Legacy X.509 `gem cert` signatures: opt-in to verify, rarely used, not exposed by the API. |
| **Go** | ✗ no | – | – | n/a | n/a | by construction | sum.golang.org, Google's own append-only Merkle log of module hashes with signed tree heads, checked by the go command by default. A transparency log like Rekor, but of hashes, not publisher identities. |
| **Maven Central** | ✓ yes | 2025-01 | 0% (0/1000) | yes | no (Maven 3/4) | signed claim (?) | Mandatory PGP signatures on every file: long-lived publisher keys, not logged, not checked by Maven by default. |
| **Packagist** | ◐ planned | – | – | n/a | n/a | by construction | A login-gated log of security events (ownership, maintainers, version references); not a log of artifacts. |

Latest releases with a Sigstore attestation, by what it carries (random active packages):

| | With an attestation | SLSA provenance predicate | Other predicate or bare signature | Names the source commit | Names none |
|---|---:|---:|---:|---:|---:|
| **PyPI** | 215 | 0 | 215 | 215 | 0 |
| **npm** | 128 | 128 | 0 | 128 | 0 |
| **RubyGems** | 55 | 0 | 55 | 55 | 0 |

In this snapshot's cache, every PyPI attestation uses PyPI's publish predicate (`https://docs.pypi.org/attestations/publish/v1`),
every RubyGems one is a bare message signature, and npm accepts only SLSA provenance; a commit is named by the Fulcio
certificate's source repository digest (PyPI, RubyGems, Maven; Google Cloud publishers on PyPI name none) or by npm's SLSA
statement (its certificate is not read).

No install client checks Sigstore bundles by default, including newer ones (uv, pnpm, Yarn, Bun, Gradle).
The only check is npm's opt-in `npm audit signatures`, run after install.

*Source binding*: how a release is bound to the commit it was built from. *Signed claim*: the build workflow signs a
statement naming repository and commit that a consumer can verify (opt-in per release). *Registry record*: the registry
stores the commit from the CI's OIDC token, which a consumer cannot verify. *By construction*: there is no separate build
artifact; the registry or proxy serves the repository content at the tagged commit. (?) marks a binding the curated
sources do not state outright; the notes say what the data shows.

### Post-quantum exposure (verified 2026-10-14, TLS measured live)

| | Install hash | Publisher signature | Registry signature | Transparency log | Transport (TLS) | Publish credential | MFA |
|---|---|---|---|---|---|---|---|
| **PyPI** | ✓ SHA-256 | ✗ ECDSA P-256 | – | ◐ SHA-256 · ECDSA | ◐ X25519MLKEM768 | ✗ OIDC RS256 | ◐ TOTP · WebAuthn |
| **npm** | ✓ SHA-512 | ✗ ECDSA P-256 | ✗ ECDSA P-256 | ◐ SHA-256 · ECDSA | ✗ TLS 1.2 · X25519 | ✗ OIDC RS256 | ◐ TOTP · WebAuthn |
| **crates.io** | ✓ SHA-256 | – | – | – | ◐ X25519MLKEM768 | ✗ OIDC RS256 | ◐ via GitHub |
| **RubyGems** | ✓ SHA-256 | ✗ ECDSA P-256 | – | ◐ SHA-256 · ECDSA | ◐ X25519MLKEM768 | ✗ OIDC RS256 | ◐ TOTP · WebAuthn |
| **Go** | ✓ SHA-256 | – | ✗ Ed25519 | ◐ SHA-256 · Ed25519 | ◐ X25519MLKEM768 | ✗ forge SSH key | – |
| **Maven Central** | ⚠ SHA-1 / MD5 | ✗ PGP RSA/EdDSA | – | ◐ SHA-256 · ECDSA | ◐ X25519MLKEM768 | ✓ bearer token | ✓ TOTP (optional) |
| **Packagist** | ⚠ git SHA-1 | – | – | – | ◐ mixed | ✗ forge SSH key | ✓ TOTP (optional) |

✓ post-quantum safe (hash ≥ 256 bits or symmetric secret) · ◐ partly (hash-chained log with classical
checkpoint signatures, hybrid TLS with classical certificates, TOTP beside WebAuthn) · ✗ broken by a quantum
computer (RSA, ECDSA, EdDSA) · ⚠ weak already (SHA-1, MD5) · – not used.

Every signature in every ecosystem is classical, Sigstore included (its ML-DSA instance is targeted for
mid-2027). What is already post-quantum safe is the hashing: lockfile and index hashes everywhere except
Maven (SHA-1) and Packagist (git SHA-1), and the Merkle trees under Rekor and sum.golang.org.

## Headline numbers

Latest version, against the 2024Q1 quarter anchor. Cells with no mechanism or not exposed are omitted; see matrix.md.

| Signal | Ecosystem | Availability | Latest | Unknown | 2024Q1 |
|---|---|---|---:|---:|---:|
| Trusted publishing | PyPI | inferred | 22% | 785 | 0% (n=238) |
| Trusted publishing | npm | observable | 11% | 0 | 0% (n=200) |
| Trusted publishing | crates.io | observable | 7% | 0 | 0% (n=167) |
| Trusted publishing | RubyGems | inferred | 12% | 7 | 0% (n=475) |
| Signed | PyPI | observable | 22% | 0 | 0% (n=238) |
| Signed | npm | observable | 13% | 0 | 3% (n=200) |
| Signed | RubyGems | inferred | 6% | 945 | 0% (n=475) |
| Signed | Maven Central | observable | 99% | 0 | 98% (n=350) |
| Source named | PyPI | observable | 22% | 0 | 0% (n=238) |
| Source named | npm | observable | 13% | 0 | 3% (n=200) |
| Source named | RubyGems | inferred | 6% | 945 | 0% (n=475) |
| Source named | Maven Central | observable | 0% | 0 | 0% (n=350) |

### Trust-signal adoption among random active packages, latest version (snapshot 20261025-1832Z)

| | Trusted publishing | Signed | Source named |
|---|---|---|---|
| **PyPI** | ≥ 22% (215/1000) [19–24%] ⇄ | 22% (215/1000) [19–24%] ⇄ | 22% (215/1000) [19–24%] |
| **npm** | 11% (112/1000) [9–13%] | 13% (128/1000) [11–15%] | 13% (128/1000) [11–15%] |
| **crates.io** | 7% (72/1000) [6–9%] | — no mechanism | — no mechanism |
| **RubyGems** | ≥ 12% (115/1000) [10–14%] | ≥ 6% (55/1000) [4–7%] | ≥ 6% (55/1000) [4–7%] |
| **Go** | n/a — the forge account publishes | — no mechanism | — no mechanism |
| **Maven Central** | — no mechanism | 99% (994/1000) [99–100%] · mandatory | 0% (0/1000) [0–0%] |
| **Packagist** | n/a — the forge account publishes | — no mechanism | — no mechanism |

Percentages are true / all sampled packages with an extracted latest version, so `unknown` counts as not adopted.
Brackets give the 95% Wilson interval.
`≥` marks an inferred signal, where the figure is a lower bound. *No mechanism*: the ecosystem has no such
feature. *Not exposed*: the feature exists but the registry's public API does not reveal who uses it.
*Mandatory*: required registry-wide by policy.

Inferred cells, and what they are inferred from:

- **PyPI · Trusted publishing**: PEP 740 provenance present ⇒ Trusted Publishing. Attestations are issued only via Trusted Publishing, but Trusted Publishing need not emit them; absence is unknown.
- **RubyGems · Trusted publishing**: version page "Pushed by": trusted publisher ⇒ true, user (API key) ⇒ false; or attestations present ⇒ true. The pusher is shown on /gems/{g}/versions/{v} but in no JSON endpoint. Versions pushed before rubygems.org recorded pushers show none and stay unknown, so the share is a lower bound. Attestations are accepted only from trusted-publishing pushes (Pusher#verify_sigstore).
- **RubyGems · Signed**: /api/v1/attestations/{g}-{v}.json non-empty ⇒ signed; a bundle's Fulcio certificate names repository and commit ⇒ source named; empty ⇒ unknown. Legacy gem-cert signatures are not exposed, so a release without an attestation is unknown, not unsigned.
- **RubyGems · Source named**: /api/v1/attestations/{g}-{v}.json non-empty ⇒ signed; a bundle's Fulcio certificate names repository and commit ⇒ source named; empty ⇒ unknown. Legacy gem-cert signatures are not exposed, so a release without an attestation is unknown, not unsigned.

⇄ marks columns read from one mechanism. They move together and are one piece of evidence, not two:

- **PyPI**: Trusted publishing and Signed are both read from a PEP 740 attestation on any file of the release (trusted publishing is inferred from it).

*Signed* and *Source named* are the signed-claim ladder (none < signed < source named), derived from the stored signals
and claim columns when aggregating ([methodology](../../../../docs/methodology.md#census-dimensions)): *Signed* is any signature, whatever
its content names (Maven's PGP `.asc`, present but not verified, included); *Source named* is a Sigstore certificate or
npm SLSA statement naming repository and commit. MFA is a registry policy (governance table; RubyGems' per-gem flag is
footnote data there), and registry integrity is entry point (F) of the threat coverage matrix. The stored signals stay
in `signals.csv` with their evidence, and each release's claim in `claims.csv`.
