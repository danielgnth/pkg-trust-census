import { earliestOf } from "../../core/versions.ts";
import { WireParseError } from "../../core/wire.ts";
import type { GemVersion } from "./endpoints.ts";
import type { GemVersionRecord, IndexedGemBuild } from "./signals.ts";

export const RUBYGEMS_ATTESTATIONS_SINCE = "2024-11-14T00:00:00Z";

export type RubygemsPusher =
  | { kind: "trusted_publisher"; name: string }
  | { kind: "user" }
  | null;

/**
 * Verifies RubyGems version-page HTML landmarks, then parses the "Pushed by" section
 * (`/profiles/*` -> user API key, `alt="GitHub"` -> trusted publisher, absent -> null).
 */
export function parseRubygemsVersionPageHtml(html: string): { pushedBy: RubygemsPusher } {
  if (!/>(?:SHA 256 checksum|Pushed by|Authors)<\/h3>|class="gem__/i.test(html)) {
    throw new WireParseError("rubygems.version_page", "missing RubyGems version-page HTML landmarks");
  }
  const start = html.indexOf(">Pushed by</h3>");
  if (start < 0) return { pushedBy: null };
  const next = html.indexOf("<h3", start + 1);
  const section = html.slice(start, next < 0 ? undefined : next);
  if (/href="\/profiles\//.test(section)) return { pushedBy: { kind: "user" } };
  const title = /alt="GitHub"[^>]*title="([^"]+)"|title="([^"]+)"[^>]*alt="GitHub"/.exec(section);
  if (title) {
    return {
      pushedBy: {
        kind: "trusted_publisher",
        name: decodeHtmlEntities((title[1] ?? title[2])!),
      },
    };
  }
  return { pushedBy: null };
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

/**
 * Decodes the HTML character references an attribute value can hold, in one pass (so `&amp;lt;`
 * stays `&lt;`), as the verifier's DOM parse does; unescaping only `&amp;` made a workflow title
 * with `&quot;` or `&#39;` differ from the verified value.
 */
function decodeHtmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[ref.toLowerCase()] ?? whole;
  });
}

export function rubygemsPlatformSuffix(record: GemVersionRecord): string {
  const platform = record.primaryBuild?.build.platform;
  return platform && platform !== "ruby" ? `-${platform}` : "";
}

export function groupRubygemsBuilds(buildsRaw: readonly GemVersion[]): GemVersionRecord[] {
  const byNumber = new Map<string, IndexedGemBuild[]>();
  for (const [index, build] of buildsRaw.entries()) {
    const list = byNumber.get(build.number) ?? [];
    list.push({ build, index });
    byNumber.set(build.number, list);
  }

  return [...byNumber].map(([version, builds]) => {
    const earliest = earliestOf(builds, (b) => b.build.created_at);
    const primaryBuild =
      builds.find((b) => !b.build.platform || b.build.platform === "ruby") ?? builds[0];
    return {
      version,
      builds,
      publishedAt: earliest?.at ?? null,
      earliestBuildIndex: earliest?.item.index ?? null,
      primaryBuild,
      prerelease: builds.some((b) => Boolean(b.build.prerelease)),
    };
  });
}
