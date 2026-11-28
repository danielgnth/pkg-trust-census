# Paper dimensions — snapshot 20261025-1832Z

Every number the paper's census and survey sections use, top and random sample side by side, latest release unless
stated. Brackets: 95% Wilson interval. `≥`: a lower bound (unknowns count as not adopted). The pgfplots tables are in
[`paper/`](paper/). Method: [methodology](../../../docs/methodology.md#census-dimensions).

## 1–2. Trusted publishing and signed claim strength

| Platform | Trusted publishing (top) | Trusted publishing (random) | Signed (top) | Signed (random) | Source named (top) | Source named (random) |
|---|---|---|---|---|---|---|
| **PyPI** | ≥ 44% [40–49%] (222/500) | ≥ 22% [19–24%] (215/1000) | 44% [40–49%] (222/500) | 22% [19–24%] (215/1000) | 41% [37–45%] (205/500) | 22% [19–24%] (215/1000) |
| **npm** | 34% [30–38%] (170/500) | 11% [9–13%] (112/1000) | 34% [30–38%] (170/500) | 13% [11–15%] (128/1000) | 34% [30–38%] (170/500) | 13% [11–15%] (128/1000) |
| **crates.io** | 16% [13–19%] (79/500) | 7% [6–9%] (72/1000) | no mechanism | no mechanism | no mechanism | no mechanism |
| **RubyGems** | ≥ 22% [19–26%] (112/500) | ≥ 12% [10–14%] (115/1000) | ≥ 16% [13–19%] (78/500) | ≥ 6% [4–7%] (55/1000) | ≥ 16% [13–19%] (78/500) | ≥ 6% [4–7%] (55/1000) |
| **Go** | n/a (forge account publishes) | n/a (forge account publishes) | no mechanism | no mechanism | no mechanism | no mechanism |
| **Maven Central** | no mechanism | no mechanism | 96% [94–98%] (481/500) | 99% [99–100%] (994/1000) | 0% [0–1%] (2/500) | 0% [0–0%] (0/1000) |
| **Packagist** | n/a (forge account publishes) | n/a (forge account publishes) | no mechanism | no mechanism | no mechanism | no mechanism |

*Signed* counts signed and source named together. PyPI and RubyGems show trusted publishing only through an attestation
(RubyGems also on the version page), so an upload without one is unknown and the cell is a lower bound. Maven Central has
no trusted publishing; on Go and Packagist the forge account publishes. RubyGems without an attestation is unknown for
*signed*: legacy gem-cert signatures are not exposed. Maven's *signed* is the PGP `.asc` (present, not verified).

### Claim ladder, latest release

| Platform | none · signed · source named · unknown (top) | none · signed · source named · unknown (random) |
|---|---|---|
| **PyPI** | 56% · 3% · 41% · 0% (n=500) | 79% · 0% · 22% · 0% (n=1000) |
| **npm** | 66% · 0% · 34% · 0% (n=500) | 87% · 0% · 13% · 0% (n=1000) |
| **RubyGems** | 0% · 0% · 16% · 84% (n=500) | 0% · 0% · 6% · 95% (n=1000) |
| **Maven Central** | 4% · 96% · 0% · 0% (n=500) | 1% · 99% · 0% · 0% (n=1000) |

### What the signed claims name

Readable Sigstore certificates and npm SLSA statements, with repository, commit and workflow counted apart. If a claim
named a repository but no commit, or a commit but no workflow, two levels (signed, source named) would not be enough.

| Platform | Sample | Releases | Claims | Unread | Repo + commit | Repo, no commit | Commit, no repo | Neither | Commit, no workflow | Signed, no source (any signature) |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| PyPI | top | latest | 222 | 0 | 205 | 0 | 0 | 17 | 0 | 17 |
| PyPI | top | latest + anchors | 904 | 0 | 846 | 0 | 0 | 58 | 0 | 58 |
| npm | top | latest | 170 | 0 | 170 | 0 | 0 | 0 | 0 | 0 |
| npm | top | latest + anchors | 694 | 0 | 694 | 0 | 0 | 0 | 0 | 0 |
| RubyGems | top | latest | 78 | 0 | 78 | 0 | 0 | 0 | 0 | 0 |
| RubyGems | top | latest + anchors | 230 | 0 | 230 | 0 | 0 | 0 | 0 | 0 |
| Maven Central | top | latest | 2 | 0 | 2 | 0 | 0 | 0 | 0 | 479 |
| Maven Central | top | latest + anchors | 9 | 0 | 9 | 0 | 0 | 0 | 0 | 3023 |
| PyPI | random | latest | 215 | 0 | 215 | 0 | 0 | 0 | 0 | 0 |
| PyPI | random | latest + anchors | 371 | 0 | 371 | 0 | 0 | 0 | 0 | 0 |
| npm | random | latest | 128 | 0 | 128 | 0 | 0 | 0 | 0 | 0 |
| npm | random | latest + anchors | 257 | 0 | 257 | 0 | 0 | 0 | 0 | 0 |
| RubyGems | random | latest | 55 | 0 | 55 | 0 | 0 | 0 | 0 | 0 |
| RubyGems | random | latest + anchors | 92 | 0 | 92 | 0 | 0 | 0 | 0 | 0 |
| Maven Central | random | latest | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 994 |
| Maven Central | random | latest + anchors | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 3362 |

*Signed, no source* is every release at the signed level: claims that name neither repository nor commit, and Maven's
PGP-only releases.

## 3. Trust downgrade

Latest release below the strongest level of a release published before it (by date; pre-releases left out of a stable
release's history), on the ladder none < signed < source named < trusted publisher with source named < staged publish
(npm, as pnpm's `trustPolicy: no-downgrade`). crates.io's trusted publishing is an unsigned registry record, its own
level above none.

| Platform | History | Downgrades (top) | Downgrades (random) | Had earlier evidence (top) | Had earlier evidence (random) | Transitions (top) | Transitions (random) |
|---|---|---|---|---|---|---|---|
| **PyPI** | all releases | 2% [1–4%] (12/500) | 1% [0–1%] (6/1000) | 213 | 165 | trusted publisher + source named → none: 12 | trusted publisher + source named → none: 6 |
| **npm** | all releases | 0% [0–1%] (0/500) | 1% [0–2%] (8/1000) | 151 | 113 | – | trusted publisher + source named → none: 1; staged publish → none: 1; source named → none: 5; staged publish → source named: 1 |
| **crates.io** | all releases | 0% [0–1%] (2/500) | 0% [0–1%] (3/1000) | 63 | 65 | trusted publisher (unsigned) → none: 2 | trusted publisher (unsigned) → none: 3 |
| **RubyGems** | all releases | 1% [1–3%] (7/500) | 0% [0–1%] (3/1000) | 66 | 40 | trusted publisher + source named → none: 7 | trusted publisher + source named → none: 3 |
| **Go** | left out: one level only: modules carry no signature and no publisher identity (the checksum database records every version alike) | – | – | – | – | – | – |
| **Maven Central** | stored releases | ≥ 0% [0–1%] (0/500) | ≥ 0% [0–0%] (0/1000) | 361 | 618 | – | – |
| **Packagist** | left out: one level only: nothing is signed and nothing is uploaded | – | – | – | – | – | – |

On PyPI and RubyGems a downgrade means the latest release lost the attestation an earlier one had; it may still have been
published through trusted publishing. Maven's history is the latest release against its stored quarter anchors only, so
its share is a lower bound (`≥`).

## 4. Eligible releases

Each per-package mechanism over all sampled packages and over those whose latest release was published on or after the
mechanism's launch in that ecosystem.

| Platform | Mechanism | Launch | All (top) | All (random) | Eligible (top) | Eligible (random) |
|---|---|---|---|---|---|---|
| **PyPI** | Trusted publishing | 2024-11-14 — Trusted publishing launched on 2023-04-20, but this census sees it only through PEP 740 attestations, generally available since 2024-11-14. | ≥ 44% [40–49%] (222/500) | ≥ 22% [19–24%] (215/1000) | ≥ 49% [44–53%] (221/452) | ≥ 26% [23–29%] (215/819) |
| **PyPI** | Signed | 2024-11-14 | 44% [40–49%] (222/500) | 22% [19–24%] (215/1000) | 49% [44–53%] (221/452) | 26% [23–29%] (215/819) |
| **PyPI** | Source named | 2024-11-14 | 41% [37–45%] (205/500) | 22% [19–24%] (215/1000) | 45% [41–50%] (204/452) | 26% [23–29%] (215/819) |
| **npm** | Trusted publishing | 2025-07-31 | 34% [30–38%] (170/500) | 11% [9–13%] (112/1000) | 56% [50–62%] (170/303) | 21% [18–24%] (112/541) |
| **npm** | Signed | 2023-09-26 — General availability of provenance; it was in public beta from April 2023, so a few earlier releases carry it. | 34% [30–38%] (170/500) | 13% [11–15%] (128/1000) | 44% [39–49%] (170/386) | 13% [11–15%] (128/997) |
| **npm** | Source named | 2023-09-26 — npm accepts provenance only as an SLSA statement naming the source. | 34% [30–38%] (170/500) | 13% [11–15%] (128/1000) | 44% [39–49%] (170/386) | 13% [11–15%] (128/997) |
| **crates.io** | Trusted publishing | 2025-07-11 | 16% [13–19%] (79/500) | 7% [6–9%] (72/1000) | 20% [16–24%] (79/403) | 9% [7–11%] (72/808) |
| **crates.io** | Token lockout | 2026-01-21 | 15% [13–19%] (77/500) | 4% [3–5%] (35/1000) | 22% [18–27%] (77/346) | 5% [3–7%] (34/702) |
| **RubyGems** | Trusted publishing | 2023-12-14 | ≥ 22% [19–26%] (112/500) | ≥ 12% [10–14%] (115/1000) | 29% [25–34%] (112/386) | 12% [10–14%] (115/971) |
| **RubyGems** | Signed | 2024-12-01 — The month of the RubyGems release that added `gem push --attestation`, as the December 2024 update reports; the post gives no day. | ≥ 16% [13–19%] (78/500) | ≥ 6% [4–7%] (55/1000) | ≥ 22% [18–27%] (78/354) | ≥ 7% [5–9%] (55/814) |
| **RubyGems** | Source named | 2024-12-01 — As for signed. | ≥ 16% [13–19%] (78/500) | ≥ 6% [4–7%] (55/1000) | ≥ 22% [18–27%] (78/354) | ≥ 7% [5–9%] (55/814) |
| **Maven Central** | Signed | always (mandatory) — PGP signatures have been required since before the backfill (not retroactively). | 96% [94–98%] (481/500) | 99% [99–100%] (994/1000) | 96% [94–98%] (481/500) | 99% [99–100%] (994/1000) |
| **Maven Central** | Source named | 2025-01-28 — The Portal's validation of Sigstore bundles; a few bundles were uploaded before it. | 0% [0–1%] (2/500) | 0% [0–0%] (0/1000) | 1% [0–2%] (2/346) | 0% [0–0%] (0/823) |

## 5. Activity

Packages whose newest stored release (the latest, or a quarter anchor) is older than 36 months before the snapshot.
The random sample is active by construction (a release in the 36 months), so its share is near 0 by definition.

| Platform | No release in 36 months (top) | No release in 36 months (random) |
|---|---|---|
| **PyPI** | 5% [3–7%] (25/500) | 0% [0–1%] (2/1000) |
| **npm** | 23% [19–26%] (113/500) | 0% [0–1%] (2/1000) |
| **crates.io** | 7% [5–9%] (34/500) | 0% [0–1%] (1/1000) |
| **RubyGems** | 22% [19–26%] (110/500) | 0% [0–1%] (3/1000) |
| **Go** | 40% [36–45%] (202/500) | 0% [0–1%] (4/1000), 1 undated |
| **Maven Central** | 26% [23–30%] (132/500) | 0% [0–1%] (2/1000) |
| **Packagist** | 7% [5–9%] (34/500) | 0% [0–1%] (2/1000) |

## 6. Adoption over time

Per quarter from 2024Q1: the newest stable release published by the quarter's end that the registry still lists today
(yanked releases excluded; binary search over the version list for Go and Maven). Series: `timeseries.csv`,
`paper/adoption_over_time_<signal>_<sample>.csv`; chart `charts/adoption.svg`.

| Platform | Signal | 2024Q1 → latest (top) | 2024Q1 → latest (random) |
|---|---|---|---|
| **PyPI** | Trusted publishing | ≥ 0% (n=463) → ≥ 44% (n=500) | ≥ 0% (n=238) → ≥ 22% (n=1000) |
| **npm** | Trusted publishing | 0% (n=475) → 34% (n=500) | 0% (n=200) → 11% (n=1000) |
| **crates.io** | Trusted publishing | 0% (n=480) → 16% (n=500) | 0% (n=167) → 7% (n=1000) |
| **RubyGems** | Trusted publishing | ≥ 1% (n=500) → ≥ 22% (n=500) | ≥ 0% (n=475) → ≥ 12% (n=1000) |
| **PyPI** | Signed | 0% (n=463) → 44% (n=500) | 0% (n=238) → 22% (n=1000) |
| **npm** | Signed | 5% (n=475) → 34% (n=500) | 3% (n=200) → 13% (n=1000) |
| **RubyGems** | Signed | ≥ 0% (n=500) → ≥ 16% (n=500) | ≥ 0% (n=475) → ≥ 6% (n=1000) |
| **Maven Central** | Signed | 95% (n=500) → 96% (n=500) | 98% (n=350) → 99% (n=1000) |
| **PyPI** | Source named | 0% (n=463) → 41% (n=500) | 0% (n=238) → 22% (n=1000) |
| **npm** | Source named | 5% (n=475) → 34% (n=500) | 3% (n=200) → 13% (n=1000) |
| **RubyGems** | Source named | ≥ 0% (n=500) → ≥ 16% (n=500) | ≥ 0% (n=475) → ≥ 6% (n=1000) |
| **Maven Central** | Source named | 0% (n=500) → 0% (n=500) | 0% (n=350) → 0% (n=1000) |

## 7–9. Token lockout, MFA, registry integrity

| Platform | crates.io `trustpub_only` (top) | crates.io `trustpub_only` (random) | RubyGems `rubygems_mfa_required` (top) | RubyGems `rubygems_mfa_required` (random) |
|---|---|---|---|---|
| | 15% [13–19%] (77/500) | 4% [3–5%] (35/1000) | 24% [21–28%] (121/500) | 31% [28–34%] (310/1000) |

Token lockout per registry and MFA policy: the governance table ([policies.md](policies.md), rows *Token lockout* and *MFA
required*). crates.io's `trustpub_only` is the crate's current setting, not per release. RubyGems' per-gem MFA flag is
footnote data, not an adoption column. Registry integrity (npm registry signatures, Go's checksum database) is entry point
(F) of the coverage matrix.

## 10. Threat coverage

| Platform | A | B | C | D | E | F | G | H |
|---|---|---|---|---|---|---|---|---|
| **PyPI** | partial R | none | none † | none | partial R | none | opt-in C | none † |
| **npm** | partial R | none | none † | opt-in M+C | partial R | none | enforced | none † |
| **crates.io** | opt-in M ? | none | none † | opt-in M ? | partial R | none | none | none † |
| **RubyGems** | partial R ? | none | none † | opt-in M ? | partial R ? | opt-in M+C | none | none † |
| **Go** | n/a | none | n/a | n/a | enforced | enforced | enforced | none † |
| **Maven Central** | none | none | none † | opt-in C | enforced | opt-in C | enforced | none † |
| **Packagist** | n/a | none | n/a | n/a | enforced | none | enforced | none † |

M maintainer, C consumer, R registry. `?` uncertain (the source does not settle it); `†` unsourced (no curated source at
all). Mechanisms and sources: [coverage.md](coverage.md).
