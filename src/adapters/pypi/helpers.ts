import { explain } from "@renovatebot/pep440";
import type { Validated } from "../../core/endpoint.ts";
import { earliestOf } from "../../core/versions.ts";
import type { pypiSimpleIndex } from "./endpoints.ts";
import type { IndexedPypiFile, PypiVersionRecord } from "./signals.ts";

export const SIMPLE_ACCEPT = "application/vnd.pypi.simple.v1+json";

const ARCHIVE_SUFFIXES = [
  ".tar.gz",
  ".tar.bz2",
  ".tar.xz",
  ".tar.Z",
  ".tgz",
  ".zip",
  ".whl",
  ".egg",
  ".exe",
  ".msi",
  ".rpm",
  ".dmg",
  ".tar",
];

/** PEP 503 canonical project name. */
export function normalizePypiName(name: string): string {
  return name.replace(/[-_.]+/g, "-").toLowerCase();
}

export function pypiSimpleUrl(name: string): string {
  return `https://pypi.org/simple/${normalizePypiName(name)}/`;
}

export function pypiJsonUrl(name: string): string {
  return `https://pypi.org/pypi/${normalizePypiName(name)}/json`;
}

/** PEP 440 pre-release / developmental release predicate. */
export function isPep440Prerelease(v: string): boolean {
  return explain(v)?.is_prerelease ?? false;
}

/** Attributes a PyPI distribution filename to one of the project's known versions. */
export function pypiFileVersion(
  filename: string,
  project: string,
  versions: ReadonlySet<string>,
): string | null {
  const suffix = ARCHIVE_SUFFIXES.find((s) => filename.toLowerCase().endsWith(s.toLowerCase()));
  const stem = suffix ? filename.slice(0, -suffix.length) : filename;
  const target = normalizePypiName(project);

  for (let i = stem.indexOf("-"); i !== -1; i = stem.indexOf("-", i + 1)) {
    if (normalizePypiName(stem.slice(0, i)) !== target) continue;
    const rest = stem.slice(i + 1);
    if (versions.has(rest)) return rest;
    const head = rest.split("-")[0]!;
    if (versions.has(head)) return head;
    let best: string | null = null;
    for (const v of versions) {
      if (
        rest.startsWith(v) &&
        /^([-._]|$)/.test(rest.slice(v.length)) &&
        (!best || v.length > best.length)
      ) {
        best = v;
      }
    }
    if (best) return best;
  }
  return null;
}

export function groupPypiVersions(
  project: string,
  simple: NonNullable<Validated<typeof pypiSimpleIndex>["data"]>,
): PypiVersionRecord[] {
  const known = new Set(simple.versions ?? []);
  const byVersion = new Map<string, IndexedPypiFile[]>();
  for (const v of known) byVersion.set(v, []);

  for (const [index, file] of (simple.files ?? []).entries()) {
    const v = pypiFileVersion(file.filename, simple.name ?? project, known);
    if (v) byVersion.get(v)!.push({ file, index });
  }

  return [...byVersion].map(([version, files]) => {
    const earliest = earliestOf(files, (f) => f.file["upload-time"]);
    return {
      version,
      files,
      publishedAt: earliest?.at ?? null,
      earliestFileIndex: earliest?.item.index ?? null,
      prerelease: isPep440Prerelease(version),
      yanked:
        files.length > 0 &&
        files.every((f) => f.file.yanked !== false && f.file.yanked !== undefined),
    };
  });
}
