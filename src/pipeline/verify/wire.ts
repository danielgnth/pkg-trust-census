/**
 * Independent projectors for the non-JSON wire formats (Maven XML and directory HTML, RubyGems
 * version pages, Go text endpoints), parsed with `linkedom`'s DOM rather than the adapters'
 * regex projectors, so a projector bug cannot pass its own check.
 */

import { parseHTML } from "linkedom";

interface DomEl {
  tagName: string;
  textContent: string | null;
  nextSibling: { textContent: string | null } | null;
  getAttribute(name: string): string | null;
  querySelector(sel: string): DomEl | null;
  querySelectorAll(sel: string): Iterable<DomEl>;
}

interface DomDoc {
  body: DomEl;
  querySelector(sel: string): DomEl | null;
  querySelectorAll(sel: string): Iterable<DomEl>;
}

function parseDoc(markup: string): DomDoc {
  return parseHTML(`<!doctype html><html><body>${markup}</body></html>`).document as unknown as DomDoc;
}

function verifyProjectMavenXml(xml: string): unknown {
  const document = parseDoc(xml);
  const meta = document.querySelector("metadata");
  if (!meta) throw new Error("missing <metadata> element");
  const release = meta.querySelector("versioning > release")?.textContent?.trim() || null;
  const versions = Array.from(meta.querySelectorAll("versioning > versions > version"))
    .map((el) => el.textContent?.trim() ?? "")
    .filter(Boolean);
  return { release, versions };
}

function verifyProjectMavenDirHtml(html: string): unknown {
  const document = parseDoc(html);
  const anchors = Array.from(document.querySelectorAll("a[href]"));
  if (anchors.length === 0 && !/<pre|<html/i.test(html)) {
    throw new Error("missing directory listing HTML landmarks");
  }
  const entries: Record<string, string | null> = {};
  for (const a of anchors) {
    const href = a.getAttribute("href") ?? "";
    if (!href.endsWith("/") || href === "../" || href.slice(0, -1).includes("/")) continue;
    const trailing = a.nextSibling?.textContent ?? "";
    const m = /^\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2}|-)/.exec(trailing);
    if (!m) continue;
    entries[decodeURIComponent(href.slice(0, -1))] =
      m[1] === "-" ? null : `${m[1]!.replace(" ", "T")}:00Z`;
  }
  return { entries };
}

function verifyProjectRubygemsHtml(html: string): unknown {
  const document = parseDoc(html);
  const headings = Array.from(document.querySelectorAll("h3"));
  const hasLandmark =
    headings.some((h) => {
      const t = h.textContent?.trim();
      return t === "SHA 256 checksum" || t === "Pushed by" || t === "Authors";
    }) || document.querySelector('[class*="gem__"]') !== null;
  if (!hasLandmark) throw new Error("missing RubyGems version-page HTML landmarks");

  const pushedHeading = headings.find((h) => h.textContent?.trim() === "Pushed by");
  if (!pushedHeading) return { pushedBy: null };

  const allEls = Array.from(document.body.querySelectorAll("*"));
  const startIdx = allEls.indexOf(pushedHeading);
  const nextHeading = headings[headings.indexOf(pushedHeading) + 1];
  const endIdx = nextHeading ? allEls.indexOf(nextHeading) : allEls.length;
  const slice = allEls.slice(startIdx + 1, endIdx);

  if (slice.some((el) => el.tagName === "A" && (el.getAttribute("href") ?? "").startsWith("/profiles/"))) {
    return { pushedBy: { kind: "user" } };
  }
  const ghImg = slice.find((el) => el.tagName === "IMG" && el.getAttribute("alt") === "GitHub");
  const title = ghImg?.getAttribute("title");
  if (title) {
    return { pushedBy: { kind: "trusted_publisher", name: title } };
  }
  return { pushedBy: null };
}

export const INDEPENDENT_WIRE_PARSERS: Record<string, (raw: string) => unknown> = {
  "maven.metadata_xml": verifyProjectMavenXml,
  "maven.dir_listing": verifyProjectMavenDirHtml,
  "rubygems.version_page": verifyProjectRubygemsHtml,
  "go.version_list": (raw) => ({
    tags: raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  }),
  "go.sumdb_lookup": (raw) => {
    const line = raw.split(/\r?\n/)[0]?.trim() ?? "";
    return { treeRecord: line.length > 0 ? line : null };
  },
};
