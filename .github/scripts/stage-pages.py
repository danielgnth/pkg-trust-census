#!/usr/bin/env python3
"""Stage the newest committed snapshot's charts, reports, and docs into `_pages/` for Zensical."""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
OUT_ROOT = ROOT / "data" / "out"
DOCS_DIR = ROOT / "docs"
STAGE_DIR = ROOT / "_pages"

CHART_SECTIONS: list[tuple[str, str, list[tuple[str, str]]]] = [
    (
        "Latest release — adoption matrix",
        "Share of latest releases exhibiting trusted publishing, cryptographic signing, and signed source claims. Hover any cell for exact counts and availability class.",
        [
            ("matrix-top.svg", "Trusted publishing and signed claim strength (top packages)"),
            ("matrix-random.svg", "Trusted publishing and signed claim strength (random active packages)"),
        ],
    ),
    (
        "Top vs. random active packages",
        "Direct comparison between the top 500 most-used packages and the seeded random sample of 1,000 active packages per ecosystem, with 95% Wilson score intervals.",
        [
            ("layers.svg", "Top packages vs. random active packages (latest release)"),
        ],
    ),
    (
        "Adoption over time",
        "Quarterly anchor releases from 2024Q1 through the latest release for every ecosystem with the mechanism.",
        [
            ("adoption-top.svg", "Trust-mechanism adoption over time (top packages)"),
            ("adoption-random.svg", "Trust-mechanism adoption over time (random active packages)"),
        ],
    ),
    (
        "Trust downgrades",
        "Packages whose latest release carries weaker trust evidence than an earlier non-yanked release.",
        [
            ("downgrades.svg", "Trust downgrades of the latest release"),
        ],
    ),
]

SITE_CSS = """\
.md-grid {
  max-width: 90rem;
}

.chart {
  margin: 1.25rem 0;
}

.chart svg {
  display: block;
  max-width: 100%;
  height: auto;
  border-radius: 6px;
  border: 1px solid var(--md-default-fg-color--lightest);
}
"""


def github_urls() -> tuple[str, str]:
    server = os.environ.get("GITHUB_SERVER_URL", "https://github.com").rstrip("/")
    repo = os.environ.get("GITHUB_REPOSITORY", "danielgnth/pkg-trust-census")
    ref = os.environ.get("GITHUB_SHA", "main")
    return f"{server}/{repo}/blob/{ref}/", f"{server}/{repo}/tree/{ref}/"


def inline_svg(svg_path: Path, alt: str) -> str:
    raw = svg_path.read_text(encoding="utf-8").strip()
    label = html.escape(alt, quote=True)
    svg = raw.replace("<svg ", f'<svg role="img" aria-label="{label}" ', 1)
    return f'<div class="chart">\n{svg}\n</div>'


def rewrite_links(text: str, source_rel_dir: Path, staged_md_names: set[str], blob: str, tree: str) -> str:
    def repl(match: re.Match[str]) -> str:
        target = match.group(1)
        if re.match(r"^(?:https?://|mailto:|#)", target):
            return match.group(0)
        path_part, sep, frag = target.partition("#")
        if not path_part:
            return match.group(0)
        if path_part in staged_md_names:
            return match.group(0)
        resolved = Path(os.path.normpath(source_rel_dir / path_part))
        is_dir = path_part.endswith("/") or (ROOT / resolved).is_dir()
        base = tree if is_dir else blob
        suffix = f"{sep}{frag}" if sep else ""
        return f"]({base}{resolved.as_posix()}{suffix})"

    return re.sub(r"\]\(([^)\s]+)\)", repl, text)


def render_index(snapshot: Path, blob: str, tree: str, has_registry: bool) -> str:
    snap_id = snapshot.name
    agg_path = snapshot / "aggregate.json"
    ver_path = snapshot / "verification.json"

    as_of = None
    if agg_path.exists():
        agg = json.loads(agg_path.read_text(encoding="utf-8"))
        as_of = agg.get("asOf")

    ver_line = ""
    if ver_path.exists():
        ver = json.loads(ver_path.read_text(encoding="utf-8"))
        counts = ver.get("counts", {})
        status = "PASSED" if ver.get("passed") else "FAILED"
        ver_line = (
            f"Independent offline verification: **{status}** "
            f"({counts.get('uniqueResponsesVerified', 0):,} cached responses, "
            f"{counts.get('schemasValidated', 0):,} schemas, "
            f"{counts.get('fieldTraces', 0):,} field traces).\n"
        )

    snap_rel = snapshot.relative_to(ROOT).as_posix()
    lines: list[str] = [
        f"# pkg-trust-census — snapshot {snap_id}",
        "",
        "Verifiable empirical census of trust-signal adoption across seven software package registries "
        "(**PyPI**, **npm**, **crates.io**, **RubyGems**, **Go**, **Maven Central**, and **Packagist**).",
        "",
    ]
    if as_of:
        lines.append(f"Snapshot timestamp: `{as_of}`.")
    if ver_line:
        lines.append(ver_line.rstrip())

    quick_links = [
        "[Census tables](paper.md)",
        "[Run summary](summary.md)",
    ]
    if has_registry:
        quick_links.append("[Whole-registry counts](registry.md)")
    quick_links.extend(
        [
            "[Methodology](methodology.md)",
            f"[Snapshot data on GitHub]({tree}{snap_rel})",
        ]
    )
    lines.extend(["", " · ".join(quick_links), ""])

    charts_dir = snapshot / "charts"
    rendered: set[str] = set()
    for heading, intro, items in CHART_SECTIONS:
        present = [(name, alt) for name, alt in items if (charts_dir / name).is_file()]
        if not present:
            continue
        lines.extend([f"## {heading}", "", intro, ""])
        for name, alt in present:
            lines.append(inline_svg(charts_dir / name, alt))
            lines.append("")
            rendered.add(name)

    if charts_dir.is_dir():
        extras = sorted(p for p in charts_dir.glob("*.svg") if p.name not in rendered)
        if extras:
            lines.extend(["## Additional charts", ""])
            for path in extras:
                lines.append(inline_svg(path, path.stem.replace("-", " ")))
                lines.append("")

    lines.extend(
        [
            "!!! note \"Outside verification scope\"",
            "    These exploratory SVGs are rendered from `aggregate.json` by `bun run viz` "
            f"([`src-unverified/charts/`]({tree}src-unverified/charts)). "
            "Numbers cited in the paper come from the independently verified `paper/*.csv` tables "
            f"([`{snap_rel}/paper/`]({tree}{snap_rel}/paper)).",
            "",
        ]
    )
    return "\n".join(lines)


def pick_snapshot(requested: str | None) -> Path:
    if requested:
        snap = OUT_ROOT / requested
        if not snap.is_dir():
            raise SystemExit(f"Snapshot directory not found: {snap}")
        return snap
    candidates = sorted(p for p in OUT_ROOT.iterdir() if p.is_dir())
    if not candidates:
        raise SystemExit(f"No snapshots found in {OUT_ROOT}")
    return candidates[-1]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", help="Snapshot ID under data/out/ (defaults to newest)")
    args = parser.parse_args()

    snapshot = pick_snapshot(args.snapshot)
    blob, tree = github_urls()

    if STAGE_DIR.exists():
        shutil.rmtree(STAGE_DIR)
    (STAGE_DIR / "stylesheets").mkdir(parents=True, exist_ok=True)
    (STAGE_DIR / "stylesheets" / "site.css").write_text(SITE_CSS, encoding="utf-8")

    snapshot_mds = [p for p in ("paper.md", "summary.md", "registry.md") if (snapshot / p).is_file()]
    doc_mds = sorted(p.name for p in DOCS_DIR.glob("*.md"))
    staged_md_names = set(snapshot_mds) | set(doc_mds) | {"index.md"}

    snap_rel = snapshot.relative_to(ROOT)
    for name in snapshot_mds:
        raw = (snapshot / name).read_text(encoding="utf-8")
        (STAGE_DIR / name).write_text(
            rewrite_links(raw, snap_rel, staged_md_names, blob, tree),
            encoding="utf-8",
        )

    for name in doc_mds:
        raw = (DOCS_DIR / name).read_text(encoding="utf-8")
        (STAGE_DIR / name).write_text(
            rewrite_links(raw, Path("docs"), staged_md_names, blob, tree),
            encoding="utf-8",
        )

    has_registry = (snapshot / "registry.md").is_file()
    (STAGE_DIR / "index.md").write_text(
        render_index(snapshot, blob, tree, has_registry),
        encoding="utf-8",
    )

    chart_count = len(list((snapshot / "charts").glob("*.svg"))) if (snapshot / "charts").is_dir() else 0
    print(f"[pages] staged snapshot {snapshot.name} ({chart_count} charts, {len(staged_md_names)} pages) -> {STAGE_DIR.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
