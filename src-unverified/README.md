# `src-unverified/` — Outside Verification Scope

> [!IMPORTANT]
> **OUTSIDE OF VERIFICATION SCOPE.**
> Nothing here produces a number the paper cites: the paper uses the `pgfplots` CSV tables in `data/out/<snapshot>/paper/*.csv`, rendered from the `aggregate.json` that `bun run cli verify` re-sums independently (it also re-checks `paper/adoption.csv` cell by cell; see docs/methodology.md §4).

| Folder | Command | Reads | Writes |
|---|---|---|---|
| `report/` | `bun run report [--snapshot <id>]` | `data/out/<id>/aggregate.json`, `random/draw.json`, optionally `data/bigquery/<id>/attestations.json` and `data/cache/<id>/manifest.jsonl` | `paper.md` (`paper-md.ts`), `summary.md`, `layers.csv`, `requests.json`, `registry.md` / `registry.csv` (one file each) |
| `charts/` | `bun run viz [--snapshot <id>]` | `data/out/<id>/aggregate.json` only | `data/out/<id>/charts/*.svg` (one file per chart, plus `style.ts` and `figure.ts`) |
| `publish/` | `bun run publish-cache [--snapshot <id>] [--dry-run]` | `data/cache/<id>/`, `data/rankings/*_<id>*.json`, `data/out/<id>/verification.json` | Packs `cache-<id>.tar` + `.sha256` and uploads a GitHub Release via `gh` |

`shared.ts` holds what both use: reading `aggregate.json`, picking the snapshot (`--snapshot`, else the newest `asOf`), the `Ecosystems` metadata lookup, and writing files.

Boundary rules enforced by `test/architecture.test.ts`:

1. Nothing in `src/` may import from `src-unverified/`.
2. Code here reads only finished flat files; it never reads HTTP responses, modifies numbers, or runs during `extract` / `aggregate` / `verify`.
3. It imports nothing from `src/` but the dependency-free `src/types.ts`. Ecosystem labels, publishing models, and deps.dev mappings come from `aggregate.json` `ecosystems[]` (series colours follow that order), so a new ecosystem needs no change here.
