#!/usr/bin/env bun
/**
 * Snapshot cache publisher — OUTSIDE OF VERIFICATION SCOPE (see src-unverified/README.md).
 *
 * Packs a snapshot's raw response cache (`data/cache/<id>/`) and ranking files
 * (`data/rankings/*_<id>[_random].json`) into an uncompressed `.tar` archive plus a `.sha256`
 * checksum, then uploads both as a GitHub Release via `gh release create`.
 */

import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { dataRootDefault, readJsonIfExists } from "../shared.ts";

/** GitHub Releases single-asset cap (2 GiB). */
const MAX_ASSET_BYTES = 2 * 1024 ** 3;

const USAGE = `Usage: bun run publish-cache [options]

Options:
  --snapshot <id>  Snapshot ID (defaults to newest in data/snapshots/)
  --tag <tag>      GitHub release tag (defaults to cache-<snapshot>)
  --out <dir>      Directory for the generated archive (defaults to a temp dir)
  --draft          Create the GitHub release as a draft
  --dry-run        Build the .tar and .sha256 locally without uploading
  -h, --help       Show this help message
`;

function validateSnapshotId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) || id.includes("..")) {
    throw new Error(`invalid snapshot id ${JSON.stringify(id)}`);
  }
  return id;
}

async function resolveSnapshot(dataRoot: string, requested?: string): Promise<string> {
  if (requested) return validateSnapshotId(requested);
  const configs: Array<{ snapshotId: string; asOf: string }> = [];
  const dir = join(dataRoot, "snapshots");
  try {
    for await (const f of new Bun.Glob("*.json").scan(dir)) {
      configs.push(await Bun.file(join(dir, f)).json());
    }
  } catch {
    // Handled below.
  }
  const latest = configs.sort((a, b) => (a.asOf < b.asOf ? 1 : a.asOf > b.asOf ? -1 : 0))[0];
  if (!latest) throw new Error(`no snapshot found in ${dir} (pass --snapshot <id>)`);
  return validateSnapshotId(latest.snapshotId);
}

async function sha256File(path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  for await (const chunk of createReadStream(path)) {
    hasher.update(chunk as Uint8Array);
  }
  return hasher.digest("hex");
}

function runCommand(cmd: string[], env?: Record<string, string | undefined>): void {
  const proc = Bun.spawnSync({
    cmd,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
    env: env ? { ...process.env, ...env } : process.env,
  });
  if (proc.exitCode !== 0) {
    throw new Error(`${cmd[0]} exited with status ${proc.exitCode}`);
  }
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      snapshot: { type: "string" },
      tag: { type: "string" },
      out: { type: "string" },
      draft: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    console.log(USAGE.trimEnd());
    return;
  }

  const dataRoot = dataRootDefault();
  const snapshotId = await resolveSnapshot(dataRoot, values.snapshot);
  const tag = values.tag ?? `cache-${snapshotId}`;
  const dryRun = values["dry-run"];

  const cacheDir = join(dataRoot, "cache", snapshotId);
  const manifestFile = join(cacheDir, "manifest.jsonl");
  if (!(await Bun.file(manifestFile).exists())) {
    throw new Error(`missing cache manifest: ${manifestFile}`);
  }

  const verPath = join(dataRoot, "out", snapshotId, "verification.json");
  const ver = await readJsonIfExists<{ passed?: boolean; counts?: Record<string, number> }>(verPath);
  if (!ver?.passed) {
    throw new Error(`refusing to publish unverified snapshot (${verPath} missing or not passed)`);
  }

  const rankingsDir = join(dataRoot, "rankings");
  const rankingFiles: string[] = [];
  try {
    for (const entry of (await readdir(rankingsDir)).sort()) {
      if (entry.endsWith(`_${snapshotId}.json`) || entry.endsWith(`_${snapshotId}_random.json`)) {
        rankingFiles.push(join(rankingsDir, entry));
      }
    }
  } catch {
    // Rankings directory optional if empty.
  }

  const dataAbs = resolve(dataRoot);
  const parentDir = resolve(dataAbs, "..");
  const tarEntries = [cacheDir, ...rankingFiles].map((p) => relative(parentDir, resolve(p)));

  const outDir = values.out
    ? resolve(values.out)
    : dryRun
      ? resolve(".")
      : await mkdtemp(join(tmpdir(), "pkg-trust-publish-"));
  const cleanupOutDir = !values.out && !dryRun;
  await mkdir(outDir, { recursive: true });

  const archiveName = `cache-${snapshotId}.tar`;
  const archivePath = join(outDir, archiveName);
  const checksumPath = join(outDir, `${archiveName}.sha256`);

  try {
    console.log(`[publish-cache] packing ${tarEntries.length} paths -> ${archivePath}`);
    runCommand(["tar", "--exclude=.DS_Store", "-cf", archivePath, "-C", parentDir, ...tarEntries], {
      COPYFILE_DISABLE: "1",
    });

    const { size } = await stat(archivePath);
    if (size >= MAX_ASSET_BYTES) {
      throw new Error(`archive is ${formatMiB(size)}, exceeding GitHub Releases 2 GiB single-asset limit`);
    }

    const digest = await sha256File(archivePath);
    await Bun.write(checksumPath, `${digest}  ${archiveName}\n`);
    console.log(`[publish-cache] ${archiveName} (${formatMiB(size)}, sha256=${digest.slice(0, 12)}…)`);

    if (dryRun) {
      console.log(`[publish-cache] dry-run complete (skipped gh release create ${tag})`);
      return;
    }

    const counts = ver.counts ?? {};
    const notes = [
      `Raw HTTP response cache and ranking files for snapshot \`${snapshotId}\`.`,
      "",
      "### Offline verification",
      "```sh",
      `gh release download ${tag}`,
      `shasum -a 256 -c ${basename(checksumPath)}`,
      `tar -xf ${archiveName}`,
      `bun run cli verify --snapshot ${snapshotId}`,
      "```",
      "",
      `Verified offline: **${counts.uniqueResponsesVerified ?? 0}** cached responses, ` +
        `**${counts.schemasValidated ?? 0}** schemas, **${counts.fieldTraces ?? 0}** field traces.`,
    ].join("\n");

    const ghCmd = [
      "gh",
      "release",
      "create",
      tag,
      archivePath,
      checksumPath,
      "--title",
      `Snapshot cache ${snapshotId}`,
      "--notes",
      notes,
      ...(values.draft ? ["--draft"] : []),
    ];
    console.log(`[publish-cache] creating GitHub release ${tag}`);
    runCommand(ghCmd);
  } finally {
    if (cleanupOutDir) {
      await rm(outDir, { recursive: true, force: true });
    }
  }
}

if (import.meta.main) {
  await main();
}
