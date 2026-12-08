# Census Results — snapshot 20261025-1832Z

Snapshot start `2026-10-25T18:32:16.601Z`. Every `SignalPoint` is inferred from scraped registry responses, validated against [endpoints.schema.json](endpoints.schema.json), and traceable to exact response SHA-256 digests and field paths in `signals.jsonl.gz` / [signals_latest.csv](signals_latest.csv). Section 4 (`eligible.csv`) filters those scraped signals by each mechanism's GA launch date (`RegistryPlugin.launches`). LaTeX `pgfplots` tables are in [`paper/`](paper/).

Brackets denote 95% Wilson intervals; `≥` marks an inferred lower bound (where `unknown` counts against adoption).

## 1–2. Trusted publishing and signed claim strength (latest release)

| Platform | Trusted publishing (top) | Trusted publishing (random) | Signed (top) | Signed (random) | Source named (top) | Source named (random) |
|---|---|---|---|---|---|---|
| **PyPI** | ≥ 44% [40–49%] (222/500) | ≥ 22% [19–24%] (215/1000) | 44% [40–49%] (222/500) | 22% [19–24%] (215/1000) | 41% [37–45%] (205/500) | 22% [19–24%] (215/1000) |
| **npm** | 34% [30–38%] (170/500) | 11% [9–13%] (112/1000) | 34% [30–38%] (170/500) | 13% [11–15%] (128/1000) | 34% [30–38%] (170/500) | 13% [11–15%] (128/1000) |
| **crates.io** | 16% [13–19%] (79/500) | 7% [6–9%] (72/1000) | no mechanism | no mechanism | no mechanism | no mechanism |
| **RubyGems** | ≥ 22% [19–26%] (112/500) | ≥ 12% [10–14%] (115/1000) | ≥ 16% [13–19%] (78/500) | ≥ 6% [4–7%] (55/1000) | ≥ 16% [13–19%] (78/500) | ≥ 6% [4–7%] (55/1000) |
| **Go** | n/a (forge account publishes) | n/a (forge account publishes) | no mechanism | no mechanism | no mechanism | no mechanism |
| **Maven Central** | no mechanism | no mechanism | 96% [94–98%] (481/500) | 99% [99–100%] (994/1000) | 0% [0–1%] (2/500) | 0% [0–0%] (0/1000) |
| **Packagist** | n/a (forge account publishes) | n/a (forge account publishes) | no mechanism | no mechanism | no mechanism | no mechanism |

### Signed-claim ladder (latest release)

| Platform | none · signed · source named · unknown (top) | none · signed · source named · unknown (random) |
|---|---|---|
| **PyPI** | 56% · 3% · 41% · 0% (n=500) | 79% · 0% · 22% · 0% (n=1000) |
| **npm** | 66% · 0% · 34% · 0% (n=500) | 87% · 0% · 13% · 0% (n=1000) |
| **RubyGems** | 0% · 0% · 16% · 84% (n=500) | 0% · 0% · 6% · 95% (n=1000) |
| **Maven Central** | 4% · 96% · 0% · 0% (n=500) | 1% · 99% · 0% · 0% (n=1000) |

### What readable signed claims name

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

## 3. Trust downgrades

| Platform | History | Downgrades (top) | Downgrades (random) | Had earlier evidence (top) | Had earlier evidence (random) | Transitions (top) | Transitions (random) |
|---|---|---|---|---|---|---|---|
| **PyPI** | all releases | 2% [1–4%] (12/500) | 1% [0–1%] (6/1000) | 213 | 165 | trusted publisher + source named → none: 12 | trusted publisher + source named → none: 6 |
| **npm** | all releases | 0% [0–1%] (0/500) | 1% [0–2%] (8/1000) | 151 | 113 | – | staged publish → source named: 1; staged publish → none: 1; source named → none: 5; trusted publisher + source named → none: 1 |
| **crates.io** | all releases | 0% [0–1%] (2/500) | 0% [0–1%] (3/1000) | 63 | 65 | trusted publisher (unsigned) → none: 2 | trusted publisher (unsigned) → none: 3 |
| **RubyGems** | all releases | 1% [1–3%] (7/500) | 0% [0–1%] (3/1000) | 66 | 40 | trusted publisher + source named → none: 7 | trusted publisher + source named → none: 3 |
| **Go** | left out: one level only: modules carry no signature and no publisher identity | – | – | – | – | – | – |
| **Maven Central** | stored releases | ≥ 0% [0–1%] (0/500) | ≥ 0% [0–0%] (0/1000) | 361 | 618 | – | – |
| **Packagist** | left out: one level only: nothing is signed and nothing is uploaded | – | – | – | – | – | – |

## 4. Eligible-release denominators

| Platform | Mechanism | Launch | All (top) | All (random) | Eligible (top) | Eligible (random) |
|---|---|---|---|---|---|---|
| **PyPI** | Trusted publishing | 2024-11-14 — Trusted publishing launched 2023-04-20, but is observable publicly only via PEP 740 attestations (GA 2024-11-14). | ≥ 44% [40–49%] (222/500) | ≥ 22% [19–24%] (215/1000) | ≥ 49% [44–53%] (221/452) | ≥ 26% [23–29%] (215/819) |
| **PyPI** | Signed | 2024-11-14 | 44% [40–49%] (222/500) | 22% [19–24%] (215/1000) | 49% [44–53%] (221/452) | 26% [23–29%] (215/819) |
| **PyPI** | Source named | 2024-11-14 | 41% [37–45%] (205/500) | 22% [19–24%] (215/1000) | 45% [41–50%] (204/452) | 26% [23–29%] (215/819) |
| **npm** | Trusted publishing | 2025-07-31 | 34% [30–38%] (170/500) | 11% [9–13%] (112/1000) | 56% [50–62%] (170/303) | 21% [18–24%] (112/541) |
| **npm** | Signed | 2023-09-26 — General availability of provenance; public beta began April 2023. | 34% [30–38%] (170/500) | 13% [11–15%] (128/1000) | 44% [39–49%] (170/386) | 13% [11–15%] (128/997) |
| **npm** | Source named | 2023-09-26 — npm accepts provenance only as an SLSA statement naming the source. | 34% [30–38%] (170/500) | 13% [11–15%] (128/1000) | 44% [39–49%] (170/386) | 13% [11–15%] (128/997) |
| **crates.io** | Trusted publishing | 2025-07-11 | 16% [13–19%] (79/500) | 7% [6–9%] (72/1000) | 20% [16–24%] (79/403) | 9% [7–11%] (72/808) |
| **crates.io** | Token lockout | 2026-01-21 | 15% [13–19%] (77/500) | 4% [3–5%] (35/1000) | 22% [18–27%] (77/346) | 5% [3–7%] (34/702) |
| **RubyGems** | Trusted publishing | 2023-12-14 | ≥ 22% [19–26%] (112/500) | ≥ 12% [10–14%] (115/1000) | 29% [25–34%] (112/386) | 12% [10–14%] (115/971) |
| **RubyGems** | Signed | 2024-12-01 — Month of the RubyGems release adding `gem push --attestation`. | ≥ 16% [13–19%] (78/500) | ≥ 6% [4–7%] (55/1000) | ≥ 22% [18–27%] (78/354) | ≥ 7% [5–9%] (55/814) |
| **RubyGems** | Source named | 2024-12-01 — As for signed. | ≥ 16% [13–19%] (78/500) | ≥ 6% [4–7%] (55/1000) | ≥ 22% [18–27%] (78/354) | ≥ 7% [5–9%] (55/814) |
| **Maven Central** | Signed | always (mandatory) — PGP signatures mandatory since before the backfill (not retroactive). | 96% [94–98%] (481/500) | 99% [99–100%] (994/1000) | 96% [94–98%] (481/500) | 99% [99–100%] (994/1000) |
| **Maven Central** | Source named | 2025-01-28 — Central Portal validation of Sigstore bundles. | 0% [0–1%] (2/500) | 0% [0–0%] (0/1000) | 1% [0–2%] (2/346) | 0% [0–0%] (0/823) |

## 5. Activity context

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

| Platform | Signal | 2024Q1 → latest (top) | 2024Q1 → latest (random) |
|---|---|---|---|
| **PyPI** | Trusted publishing | ≥ 0% (n=463) → ≥ 44% (n=500) | ≥ 0% (n=238) → ≥ 22% (n=1000) |
| **npm** | Trusted publishing | 0% (n=475) → 34% (n=500) | 0% (n=200) → 11% (n=1000) |
| **crates.io** | Trusted publishing | 0% (n=480) → 16% (n=500) | 0% (n=167) → 7% (n=1000) |
| **RubyGems** | Trusted publishing | ≥ 1% (n=500) → ≥ 22% (n=500) | ≥ 0% (n=475) → ≥ 12% (n=1000) |
| **PyPI** | Signed | 0% (n=463) → 44% (n=500) | 0% (n=238) → 22% (n=1000) |
| **npm** | Signed | 5% (n=475) → 34% (n=500) | 3% (n=200) → 13% (n=1000) |
| **RubyGems** | Signed | ≥ 0% (n=500) → ≥ 16% (n=500) | ≥ 0% (n=475) → ≥ 6% (n=1000) |
| **Maven Central** | Signed | 95% (n=500) → 96% (n=500) | 98% (n=348) → 99% (n=1000) |
| **PyPI** | Source named | 0% (n=463) → 41% (n=500) | 0% (n=238) → 22% (n=1000) |
| **npm** | Source named | 5% (n=475) → 34% (n=500) | 3% (n=200) → 13% (n=1000) |
| **RubyGems** | Source named | ≥ 0% (n=500) → ≥ 16% (n=500) | ≥ 0% (n=475) → ≥ 6% (n=1000) |
| **Maven Central** | Source named | 0% (n=500) → 0% (n=500) | 0% (n=348) → 0% (n=1000) |

## 7. Additional scraped signals

| Measurement | Share (top) | Share (random) |
|---|---|---|
| **npm** Registry integrity (`dist.signatures`) (latest release) | 100% [99–100%] (500/500) | 100% [100–100%] (1000/1000) |
| **crates.io** Token lockout (package) | 15% [13–19%] (77/500) | 4% [3–5%] (35/1000) |
| **RubyGems** MFA required (`rubygems_mfa_required`) (latest release) | 24% [21–28%] (121/500) | 31% [28–34%] (310/1000) |
| **Go** Registry integrity (`sum.golang.org`) (latest release) | 100% [99–100%] (500/500) | 100% [100–100%] (1000/1000) |

## 8. Sample overlap & random draw accounting

| Platform | Top | Random | In both |
|---|---:|---:|---:|
| PyPI | 500 | 1000 | 2 |
| npm | 500 | 1000 | 0 |
| crates.io | 500 | 1000 | 2 |
| RubyGems | 500 | 1000 | 13 |
| Go | 500 | 1000 | 0 |
| Maven Central | 500 | 1000 | 0 |
| Packagist | 500 | 1000 | 3 |

| Platform | Name list | Names listed | Checked | Not packages | Active | Active share | Seed |
|---|---|---:|---:|---:|---:|---:|---|
| PyPI | every project in the Simple API root (PEP 691 JSON) | 922931 | 1760 | 0 | 1000 | 57% [54–59%] | `20261025-1832Z` |
| npm | deps.dev BigQuery: every NPM package name in its snapshot of 2026-10-19, ordered by FARM_FINGERPRINT(seed:name) | 12565986 | 5769 | 3785 | 1000 | 50% [48–53%] | `20261025-1832Z` |
| crates.io | crates.io database dump: crates.csv, and versions.csv created_at | 361024 | 1312 | 0 | 1000 | 76% [74–78%] | `20261025-1832Z` |
| RubyGems | RubyGems.org weekly PostgreSQL dump: rubygems, and versions.created_at and indexed | 234690 | 6704 | 1078 | 1000 | 18% [17–19%] | `20261025-1832Z` |
| Go | index.golang.org over the activity window; release dates from proxy.golang.org .info | 2357088 | 4207 | 3 | 1000 | 24% [23–25%] | `20261025-1832Z` |
| Maven Central | deps.dev BigQuery: every MAVEN package name in its snapshot of 2026-10-19, ordered by FARM_FINGERPRINT(seed:name) | 925524 | 2008 | 63 | 1000 | 51% [49–54%] | `20261025-1832Z` |
| Packagist | packages/list.json: every package name | 470538 | 3057 | 0 | 1000 | 33% [31–34%] | `20261025-1832Z` |
