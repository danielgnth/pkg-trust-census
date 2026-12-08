/**
 * Points `PKG_TRUST_DATA_DIR` at a fresh temp directory for one test file, so no test writes
 * into the repository's `data/`; restores the previous value and removes the directory after.
 * Call it before anything constructs a `ResponseCache` (which resolves its folder on creation).
 */

import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function useTempDataDir(prefix: string): string {
  const previous = process.env.PKG_TRUST_DATA_DIR;
  const dir = mkdtempSync(join(tmpdir(), prefix));
  process.env.PKG_TRUST_DATA_DIR = dir;
  afterAll(() => {
    if (previous === undefined) delete process.env.PKG_TRUST_DATA_DIR;
    else process.env.PKG_TRUST_DATA_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
