/**
 * When each per-package mechanism became available in each ecosystem, for the eligible-release
 * denominator (docs/methodology.md, Eligible releases): adoption is reported over all sampled
 * packages and over those whose latest release was published on or after the launch, since a
 * release published before cannot carry the mechanism.
 *
 * The date is the announcement's date (the post's own date, in its URL), and the quote is the
 * announcement. A mechanism mandatory since before the backfill (Maven's PGP signature) has no
 * launch: every release is eligible. Where the measurement sees the mechanism only through a later
 * one (PyPI shows trusted publishing only through attestations), the later launch is used and
 * `note` says so.
 */

import { cite, type Cite } from "../sources/index.ts";
import type { EcosystemId } from "../types.ts";

export const LAUNCH_MECHANISMS = ["trusted_publishing", "signed_claim", "source_named", "token_lockout"] as const;
export type LaunchMechanism = (typeof LAUNCH_MECHANISMS)[number];

export const LAUNCH_LABEL: Record<LaunchMechanism, string> = {
  trusted_publishing: "Trusted publishing",
  signed_claim: "Signed",
  source_named: "Source named",
  token_lockout: "Token lockout",
};

export interface Launch {
  ecosystem: EcosystemId;
  mechanism: LaunchMechanism;
  /** YYYY-MM-DD; null where every release is eligible (mandatory since before the backfill). */
  date: string | null;
  note?: string;
  sources: Cite[];
}

export const LAUNCHES: Launch[] = [
  { ecosystem: "npm", mechanism: "trusted_publishing", date: "2025-07-31", sources: [cite("npmTrustedPublishingGa", "As of today, npm trusted publishing with OpenID Connect (OIDC) is now generally available.")] },
  {
    ecosystem: "npm",
    mechanism: "signed_claim",
    date: "2023-09-26",
    note: "General availability of provenance; it was in public beta from April 2023, so a few earlier releases carry it.",
    sources: [cite("npmProvenanceGa", "npm provenance is now generally available.")],
  },
  { ecosystem: "npm", mechanism: "source_named", date: "2023-09-26", note: "npm accepts provenance only as an SLSA statement naming the source.", sources: [cite("npmProvenanceGa", "Publishing with provenance verifiably links the package back to its source repository and build instructions.")] },
  {
    ecosystem: "pypi",
    mechanism: "trusted_publishing",
    date: "2024-11-14",
    note: "Trusted publishing launched on 2023-04-20, but this census sees it only through PEP 740 attestations, generally available since 2024-11-14.",
    sources: [
      cite("pypiTrustedPublishersLaunch", "PyPI currently supports trusted publishing with GitHub Actions"),
      cite("pypiAttestationsGa", "PyPI package maintainers can now publish signed digital attestations when publishing"),
    ],
  },
  { ecosystem: "pypi", mechanism: "signed_claim", date: "2024-11-14", sources: [cite("pypiAttestationsGa", "PyPI package maintainers can now publish signed digital attestations when publishing")] },
  { ecosystem: "pypi", mechanism: "source_named", date: "2024-11-14", sources: [cite("pypiAttestationsGa", "PyPI package maintainers can now publish signed digital attestations when publishing")] },
  { ecosystem: "crates", mechanism: "trusted_publishing", date: "2025-07-11", sources: [cite("cratesUpdate202507", "We are excited to announce that we have implemented \"Trusted Publishing\" support on crates.io, as described in RFC #3691.")] },
  { ecosystem: "crates", mechanism: "token_lockout", date: "2026-01-21", sources: [cite("cratesUpdate202601", "Crate owners can now enforce Trusted Publishing for their crates.")] },
  { ecosystem: "rubygems", mechanism: "trusted_publishing", date: "2023-12-14", sources: [cite("rubygemsTrustedPublishingLaunch", "Enter the subject of today’s announcement: Trusted Publishing.")] },
  {
    ecosystem: "rubygems",
    mechanism: "signed_claim",
    date: "2024-12-01",
    note: "The month of the RubyGems release that added `gem push --attestation`, as the December 2024 update reports; the post gives no day.",
    sources: [cite("rubygemsDec2024", "adding a `--attestation` option to `gem push` for improved security")],
  },
  { ecosystem: "rubygems", mechanism: "source_named", date: "2024-12-01", note: "As for signed.", sources: [cite("rubygemsDec2024", "adding a `--attestation` option to `gem push` for improved security")] },
  { ecosystem: "maven", mechanism: "signed_claim", date: null, note: "PGP signatures have been required since before the backfill (not retroactively).", sources: [cite("mavenGpgRequirement", "One of the requirements for publishing your artifacts to the Central Repository, is that they have been signed with PGP.")] },
  {
    ecosystem: "maven",
    mechanism: "source_named",
    date: "2025-01-28",
    note: "The Portal's validation of Sigstore bundles; a few bundles were uploaded before it.",
    sources: [cite("mavenSigstoreValidation", "we have rolled out an update to the Central Publisher Portal that validates Sigstore signature files.")],
  },
];

export function launchOf(ecosystem: EcosystemId, mechanism: LaunchMechanism): Launch | undefined {
  return LAUNCHES.find((l) => l.ecosystem === ecosystem && l.mechanism === mechanism);
}
