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
