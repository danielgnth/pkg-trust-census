/** Go module proxy case-encoding: uppercase `C` -> `!c`. */
export function escapeGoModulePath(path: string): string {
  return path.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`);
}

export function goLatestUrl(modulePath: string): string {
  return `https://proxy.golang.org/${escapeGoModulePath(modulePath)}/@latest`;
}

export function goInfoUrl(modulePath: string, version: string): string {
  return `https://proxy.golang.org/${escapeGoModulePath(modulePath)}/@v/${escapeGoModulePath(version)}.info`;
}

/** Normalises Go's zero `time.Time` (`0001-01-01T00:00:00Z`) to `null` (undated). */
export function normalizeGoTime(time: string | undefined): string | null {
  if (!time || time.startsWith("0001-01-01T00:00:00")) return null;
  return time;
}

export function parseGoVersionListText(text: string): { tags: string[] } {
  const tags = text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  return { tags };
}

export function parseGoSumdbLookupText(text: string): { treeRecord: string | null } {
  const firstLine = text.split("\n")[0]?.trim() ?? "";
  return { treeRecord: firstLine || null };
}
