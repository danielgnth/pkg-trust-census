# Results — snapshot 20261025-1832Z, random active packages

As of 2026-10-25T18:32:16.601Z. Coverage, error rate and headline numbers are in the [run summary](summary.md).

A uniform random sample of each registry's active packages; the method is in the [comparison with the top sample](../layers.md).

> **Note:** This project was developed with AI assistance (Claude Code) under the author's direction.
> Every detection rule is documented in the methodology and traceable to the registry response it was
> read from, and every curated claim quotes an archived source, so results can be checked independently.
> Please verify findings before relying on them.

The threat coverage matrix, with this sample's adoption beside the top sample's, is on the [top sample's page](../coverage.md).

## Trusted publishing and signed claim strength

![Census adoption matrix](charts/matrix.svg)

The [adoption matrix](matrix.md) as a table, with what each inferred cell is inferred from.

## Publishing credential

![Trusted publishing and the publishing credential](charts/publish-auth.svg)

## Adoption over time

![Trust-mechanism adoption over time](charts/adoption.svg)

![Trusted publishing adoption per quarter](charts/adoption-identity_publish.svg)

![Signed adoption per quarter](charts/adoption-signed_claim.svg)

![Source named adoption per quarter](charts/adoption-source_named.svg)

## Registry baseline

![Registry baseline](charts/baseline.svg)

Notes and sources for every cell: [registry baseline](baseline.md).

## Governance and containment

![Governance and containment](charts/policies.svg)

Notes and sources for every cell: [governance and containment](policies.md).

## Withdrawals

![Withdrawn versions](charts/withdrawals.svg)

Per package, with the version numbers: [withdrawals.csv](withdrawals.csv).

## Known advisories

![Known advisories](charts/advisories.svg)

Malware reports, which databases list each vulnerability and how late, and the method: [known advisories](advisories.md).

## Sigstore

![Sigstore support](charts/sigstore.svg)

Notes and sources for every cell: [Sigstore](sigstore.md).

## Post-quantum exposure

![Post-quantum exposure](charts/pqc.svg)

Notes and sources for every cell: [post-quantum exposure](pqc.md).

## Data

| File | Contents |
|---|---|
| [packages.csv](packages.csv) | The sampled packages |
| [signals.csv](signals.csv) | Every signal with its evidence, rule and the responses it was read from |
| [matrix.csv](matrix.csv) | Ecosystem × signal adoption |
| [timeseries.csv](timeseries.csv) | Signal adoption per quarter |
| [trust_downgrades.csv](trust_downgrades.csv) | Packages whose latest release has weaker trust evidence than an earlier one |
| [claims.csv](claims.csv) | Every stored release's signed claim level, with the repository, commit and workflow its claim names |
| [baseline.csv](baseline.csv), [policies.csv](policies.csv), [sigstore.csv](sigstore.csv), [pqc.csv](pqc.csv) | The curated tables, with their sources |
| [withdrawals.csv](withdrawals.csv) | Versions yanked, unpublished, deprecated or retracted, per package |
| [advisories.csv](advisories.csv) | Every OSV record matched to a sampled or withdrawn version, with its purl and dates |
| [sbom.cdx.json](sbom.cdx.json) | CycloneDX SBOM: the latest version of every sampled package and its known vulnerabilities |
| [aggregate.json](aggregate.json) | Everything above, as the report stage reads it |
