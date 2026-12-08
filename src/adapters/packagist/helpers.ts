import type { VersionLike } from "../../core/versions.ts";

export function isComposerBranch(v: string): boolean {
  return v.startsWith("dev-") || v.endsWith("-dev");
}

export function isComposerPrerelease(v: string): boolean {
  return isComposerBranch(v) || /(^|[-._\d])(alpha|beta|rc|a|b)[._-]?\d*$/i.test(v);
}

export function toPackagistVersionRecords(
  versions: Record<string, { time?: string | undefined; "default-branch"?: boolean | undefined }> | undefined,
): VersionLike[] {
  const entries = Object.entries(versions ?? {});
  const tagged = entries.filter(([v]) => !isComposerBranch(v));
  const chosen = tagged.length > 0 ? tagged : entries.filter(([, v]) => v["default-branch"]);
  return (chosen.length > 0 ? chosen : entries).map(([version, v]) => ({
    version,
    publishedAt: v.time ?? null,
    prerelease: isComposerPrerelease(version),
  }));
}
