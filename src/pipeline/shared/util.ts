/** Small helpers the steps share: stable ordering, join keys, grouping, and error text. */

/** Code-point string order (locale-independent, so output files are byte-stable). */
export const byCodepoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `<ecosystem>/<package>`: the key fetch errors, layer membership, and witnesses are joined on. */
export const packageKey = (p: { ecosystem: string; package: string }): string => `${p.ecosystem}/${p.package}`;

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Groups `items` by `key`, keeping each group in input order. */
export function groupBy<T>(items: Iterable<T>, key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const group = groups.get(k);
    if (group) group.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

export const count = <T>(items: readonly T[], pred: (item: T) => boolean): number =>
  items.reduce((n, item) => (pred(item) ? n + 1 : n), 0);
