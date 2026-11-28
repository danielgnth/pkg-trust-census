# Run summary — snapshot 20261025-1832Z

As of 2026-10-25T18:32:16.601Z · generated 2026-11-26T10:29:40.832Z

**3500/3500 packages extracted · error rate 0.0%** (within the < 5% target)

## Coverage

| Ecosystem | Ranked by | Sampled | No package | Fetched | Fetch errors | Extracted | Extract errors |
|---|---|---:|---:|---:|---:|---:|---:|
| PyPI | downloads | 500 | 0 | 500 | 0 | 500 | 0 |
| npm | downloads | 500 | 0 | 500 | 0 | 500 | 0 |
| crates.io | downloads | 500 | 0 | 500 | 0 | 500 | 0 |
| RubyGems | downloads | 500 | 0 | 500 | 0 | 500 | 0 |
| Go | dependents | 500 | 0 | 500 | 0 | 500 | 0 |
| Maven Central | dependents | 500 | 0 | 500 | 0 | 500 | 0 |
| Packagist | downloads | 500 | 0 | 500 | 0 | 500 | 0 |

### Publishing credential of the latest releases (snapshot 20261025-1832Z)

The trusted-publishing field read the other way round, not a separate signal.

| Platform | Trusted publisher | Account credential | Unknown | Account credential means |
|---|---:|---:|---:|---|
| **PyPI** | ≥ 44% (222) | 0% (0) | 56% (278) | account credential (API token); not distinguishable from trusted publishing without an attestation |
| **npm** | 34% (170) | 66% (330) | 0% (0) | account credential (which kind is not shown) |
| **crates.io** | 16% (79) | 84% (421) | 0% (0) | account credential (API token) |
| **RubyGems** | ≥ 22% (112) | 68% (340) | 10% (48) | account credential (user API key) |
| **Go** | – | – | – | not applicable: the forge account publishes (VCS tags) |
| **Maven Central** | 0% (0) | 100% (500) | 0% (0) | account credential (Portal user token); no trusted publishing exists |
| **Packagist** | – | – | – | not applicable: the forge account publishes (VCS tags) |

No response shows whether an account credential was a token or a login session, or whether it was long-lived or
expiring, so the census does not tell them apart. PyPI and RubyGems uploads without an attestation are unknown, so
their trusted-publisher cells are lower bounds.

### Trust downgrades of the latest release (snapshot 20261025-1832Z)

| Platform | History | Latest release weaker than an earlier one | Packages with earlier trust evidence | Transitions |
|---|---|---:|---:|---|
| **PyPI** | all releases | 2% (12/500) [1–4%] | 213 | trusted publisher + source named → none: 12 |
| **npm** | all releases | 0% (0/500) [0–1%] | 151 | – |
| **crates.io** | all releases | 0% (2/500) [0–1%] | 63 | trusted publisher (unsigned) → none: 2 |
| **RubyGems** | all releases | 1% (7/500) [1–3%] | 66 | trusted publisher + source named → none: 7 |
| **Maven Central** | stored releases | ≥ 0% (0/500) [0–1%] | 361 | – |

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

RubyGems only: 24% (121/500) [21–28%] of the sampled latest releases (top packages) set
`metadata.rubygems_mfa_required`, so they and later versions can be pushed only by an owner with MFA. No other
registry shows an MFA requirement per release, so this is not compared across registries.

### Withdrawn versions since 2024-04-01 (snapshot 20261025-1832Z)

| Platform | Mechanism | Packages withdrawing ≥ 1 version | Withdrawn versions | Why no data |
|---|---|---:|---:|---|
| **PyPI** | yanked | 19% (97/500) | 1% (248/17557) | |
| **npm** | unpublished | 3% (17/500) | <1% (18/37679) | |
| **npm** | deprecated (still installs) | 4% (22/500) | <1% (120/37679) | |
| **crates.io** | yanked | 22% (109/500) | 3% (192/5555) | |
| **RubyGems** | – | – | – | yanked versions vanish from every API, so yanks cannot be counted |
| **Go** | retracted (all time) | 6% (29/500) | 170 | |
| **Maven Central** | – | – | – | nothing can be withdrawn |
| **Packagist** | – | – | – | soft-deleted versions are not in the public API |

Counted over versions published in the window; Go's retractions are undated and counted over each module's
history. Per-package rows, with the version numbers, are in `withdrawals.csv`.

### Known advisories (OSV, queried 2026-10-27; snapshot 20261025-1832Z)

| Platform | Latest release: with a known vulnerability | Vulnerabilities | Malware reports | Release installed at the end of 2024Q1: known then → now |
|---|---:|---:|---:|---:|
| **PyPI** | 0% (1/500) | 1 | 0 | 0% → 20% (n=463) |
| **npm** | 0% (0/500) | 0 | 0 | 0% → 10% (n=475) |
| **crates.io** | 1% (4/500) | 4 | 0 | 0% → 8% (n=480) |
| **RubyGems** | 0% (0/500) | 0 | 0 | 0% → 9% (n=500) |
| **Go** | 3% (16/500) | 40 | 0 | 1% → 10% (n=477) |
| **Maven Central** | 3% (16/500) | 44 | 0 | 2% → 15% (n=500) |
| **Packagist** | 0% (1/500) | 4 | 0 | 0% → 12% (n=471) |

A vulnerability listed by several databases (GHSA, PYSEC, RUSTSEC, GO, …) counts once, and counts as known from
its first publication in any of them. The last column is about a different, older release of each package: the one
a default install chose at the end of 2024Q1, with the share that had a published advisory by then, and by the snapshot.
A low share for the latest release beside a high one for the older release means the vulnerabilities were found later
and fixed in newer releases.

#### Malware reports

| Platform | Package | Version | Report | Released | Reported | Hours | Withdrawn |
|---|---|---|---|---|---|---:|---|
| npm | ansi-regex | 6.2.1 | MAL-2025-46966 | 2025-09-08T13:14:15.663Z | 2025-09-08T17:18:30.000Z | 4.1 | unpublished |
| npm | ansi-styles | 6.2.2 | MAL-2025-46967 | 2025-09-08T13:12:10.343Z | 2025-09-08T17:07:44.000Z | 3.9 | unpublished |
| npm | axios | 0.30.4 | MAL-2026-2307 | 2026-03-31T01:00:57.285Z | 2026-03-31T03:15:49.000Z | 2.2 | unpublished |
| npm | axios | 1.14.1 | MAL-2026-2307 | 2026-03-31T00:21:58.168Z | 2026-03-31T03:15:49.000Z | 2.9 | unpublished |
| npm | chalk | 5.6.1 | MAL-2025-46969 | 2025-09-08T13:13:05.239Z | 2025-09-08T17:11:19.000Z | 4.0 | unpublished |
| npm | color-convert | 3.1.1 | GHSA-pxx3-g568-hxr4, MAL-2025-46971 | 2025-09-08T13:14:53.099Z | 2025-09-08T15:20:15.000Z | 2.1 | unpublished |
| npm | color-name | 2.0.1 | GHSA-5fvm-p68v-5wmh, MAL-2025-46972 | 2025-09-08T13:15:12.330Z | 2025-09-08T15:05:16.000Z | 1.8 | unpublished |
| npm | debug | 4.4.2 | GHSA-4x49-vf9v-38px, MAL-2025-46974 | 2025-09-08T13:12:39.973Z | 2025-09-08T14:26:51.000Z | 1.2 | unpublished |
| npm | error-ex | 1.3.3 | GHSA-6jp5-hh4c-8c5h, MAL-2025-46975 | 2025-09-08T13:16:05.782Z | 2025-09-08T15:02:53.000Z | 1.8 | unpublished |
| npm | file-entry-cache | 11.1.6 | MAL-2026-11970 | 2026-08-04T10:13:02.348Z | 2026-08-04T11:52:40.000Z | 1.7 | unpublished |
| npm | flat-cache | 6.1.24 | MAL-2026-11971 | 2026-08-04T10:10:55.001Z | 2026-08-04T10:43:17.000Z | 0.5 | unpublished |
| npm | is-arrayish | 0.3.3 | GHSA-frh7-2f84-v9mw, MAL-2025-46977 | 2025-09-08T13:15:29.824Z | 2025-09-08T15:17:54.000Z | 2.0 | unpublished |
| npm | keyv | 6.0.0 | MAL-2026-11524 | 2026-08-04T09:35:00.763Z | 2026-08-04T11:19:14.000Z | 1.7 | unpublished |
| npm | slice-ansi | 7.1.1 | MAL-2025-46979 | 2025-09-08T13:15:47.971Z | 2025-09-08T17:20:52.000Z | 4.1 | unpublished |
| npm | strip-ansi | 7.1.1 | MAL-2025-46980 | 2025-09-08T13:13:50.431Z | 2025-09-08T17:14:19.000Z | 4.0 | unpublished |
| npm | supports-color | 10.2.1 | MAL-2025-46981 | 2025-09-08T13:13:28.154Z | 2025-09-08T17:16:42.000Z | 4.1 | unpublished |
| npm | wrap-ansi | 9.0.1 | MAL-2025-46983 | 2025-09-08T13:14:36.637Z | 2025-09-08T17:19:41.000Z | 4.1 | unpublished |

Withdrawn versions with a malware report:

| Platform | Mechanism | Withdrawn versions | With a malware report |
|---|---|---:|---:|
| PyPI | yanked | 248 | 0 |
| npm | unpublished | 18 | 17 |
| npm | deprecated (still installs) | 120 | 0 |
| crates.io | yanked | 192 | 0 |
| Go | retracted (all time) | 170 | 0 |

#### Which databases list them, and how late

| Platform | Database | Vulnerabilities listed | Published first | Median days behind the first |
|---|---|---:|---:|---:|
| PyPI | GHSA | 703 | 533 | 2 h |
| PyPI | PYSEC | 609 | 199 | 37 |
| npm | GHSA | 250 | 245 | 7 |
| npm | MAL | 16 | 16 | – |
| crates.io | RUSTSEC | 87 | 86 | 13 h |
| crates.io | GHSA | 62 | 14 | 1 |
| RubyGems | GHSA | 164 | 164 | – |
| Go | GO | 227 | 81 | 8 |
| Go | GHSA | 194 | 161 | 34 |
| Maven Central | GHSA | 289 | 288 | 1 h |
| Maven Central | PYSEC | 2 | 1 | 45 |
| Packagist | GHSA | 218 | 218 | – |
| Packagist | PYSEC | 1 | 0 | 194 |

Over the vulnerabilities affecting any sampled or withdrawn version. A database whose record carries the earliest
`published` time counts as first (ties count for each); the median is over the vulnerabilities it listed later.

### Sigstore across registries (verified 2026-10-14)

4 of 7 registries accept Sigstore bundles (npm, PyPI, RubyGems, Maven Central), all logged in the
public Rekor instance. In the adoption matrix each bundle counts as a publisher signature (the share below is the
per-release transparency-log signal, which on these four registries is the bundle itself).

| | Sigstore | Since | Latest releases with a bundle | Registry verifies on upload | Best install client | Source binding | Nearest equivalent |
|---|---|---|---:|---|---|---|---|
| **PyPI** | ✓ yes | 2024-11 | 44% (222/500) | yes | no (pip 26) | signed claim (?) | None left: PGP signature uploads were removed in 2023. |
| **npm** | ✓ yes | 2023-04 | 34% (170/500) | yes | opt-in (npm 12) | signed claim | Registry-applied ECDSA signatures on every tarball (dist.signatures), also checked only by `npm audit signatures`. |
| **crates.io** | ✗ no | – | – | n/a | n/a | registry record (?) | None deployed. A TUF signing experiment exists; trusted publishing records the commit from the CI's OIDC token, but nothing is signed for consumers. |
| **RubyGems** | ✓ yes | 2024-12 | 16% (78/500) | yes | no (gem / Bundler 4) | signed claim (?) | Legacy X.509 `gem cert` signatures: opt-in to verify, rarely used, not exposed by the API. |
| **Go** | ✗ no | – | – | n/a | n/a | by construction | sum.golang.org, Google's own append-only Merkle log of module hashes with signed tree heads, checked by the go command by default. A transparency log like Rekor, but of hashes, not publisher identities. |
| **Maven Central** | ✓ yes | 2025-01 | 0% (2/500) | yes | no (Maven 3/4) | signed claim (?) | Mandatory PGP signatures on every file: long-lived publisher keys, not logged, not checked by Maven by default. |
| **Packagist** | ◐ planned | – | – | n/a | n/a | by construction | A login-gated log of security events (ownership, maintainers, version references); not a log of artifacts. |

Latest releases with a Sigstore attestation, by what it carries (top packages):

| | With an attestation | SLSA provenance predicate | Other predicate or bare signature | Names the source commit | Names none |
|---|---:|---:|---:|---:|---:|
| **PyPI** | 222 | 0 | 222 | 205 | 17 |
| **npm** | 170 | 170 | 0 | 170 | 0 |
| **RubyGems** | 78 | 0 | 78 | 78 | 0 |
| **Maven Central** | 2 | 0 | 2 | 2 | 0 |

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
| Trusted publishing | PyPI | inferred | 44% | 278 | 0% (n=463) |
| Trusted publishing | npm | observable | 34% | 0 | 0% (n=475) |
| Trusted publishing | crates.io | observable | 16% | 0 | 0% (n=480) |
| Trusted publishing | RubyGems | inferred | 22% | 48 | 1% (n=500) |
| Signed | PyPI | observable | 44% | 0 | 0% (n=463) |
| Signed | npm | observable | 34% | 0 | 5% (n=475) |
| Signed | RubyGems | inferred | 16% | 422 | 0% (n=500) |
| Signed | Maven Central | observable | 96% | 0 | 95% (n=500) |
| Source named | PyPI | observable | 41% | 0 | 0% (n=463) |
| Source named | npm | observable | 34% | 0 | 5% (n=475) |
| Source named | RubyGems | inferred | 16% | 422 | 0% (n=500) |
| Source named | Maven Central | observable | 0% | 0 | 0% (n=500) |

### Trust-signal adoption among top packages, latest version (snapshot 20261025-1832Z)

| | Trusted publishing | Signed | Source named |
|---|---|---|---|
| **PyPI** | ≥ 44% (222/500) [40–49%] ⇄ | 44% (222/500) [40–49%] ⇄ | 41% (205/500) [37–45%] |
| **npm** | 34% (170/500) [30–38%] | 34% (170/500) [30–38%] | 34% (170/500) [30–38%] |
| **crates.io** | 16% (79/500) [13–19%] | — no mechanism | — no mechanism |
| **RubyGems** | ≥ 22% (112/500) [19–26%] | ≥ 16% (78/500) [13–19%] | ≥ 16% (78/500) [13–19%] |
| **Go** | n/a — the forge account publishes | — no mechanism | — no mechanism |
| **Maven Central** | — no mechanism | 96% (481/500) [94–98%] · mandatory | 0% (2/500) [0–1%] |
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
and claim columns when aggregating ([methodology](../../../docs/methodology.md#census-dimensions)): *Signed* is any signature, whatever
its content names (Maven's PGP `.asc`, present but not verified, included); *Source named* is a Sigstore certificate or
npm SLSA statement naming repository and commit. MFA is a registry policy (governance table; RubyGems' per-gem flag is
footnote data there), and registry integrity is entry point (F) of the threat coverage matrix. The stored signals stay
in `signals.csv` with their evidence, and each release's claim in `claims.csv`.
