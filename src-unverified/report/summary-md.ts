/** `summary.md`: per layer, how many sampled packages were fetched and extracted, and the error rate. */

import type { LayerAggregate, SnapshotAggregate } from "../../src/types.ts";
import type { Ecosystems } from "../shared.ts";

export function renderSummaryMarkdown(
  eco: Ecosystems,
  snap: SnapshotAggregate,
  top: LayerAggregate,
  random: LayerAggregate | null,
): string {
  const aggs = [top, random].filter((a): a is LayerAggregate => a !== null);
  const lines: string[] = [
    `# Run Summary — snapshot ${snap.snapshotId}`,
    "",
    `As of \`${snap.asOf}\``,
    "",
  ];

  for (const a of aggs) {
    const sampled = a.coverage.reduce((s, c) => s + c.sampled - c.notPackages, 0);
    const extracted = a.coverage.reduce((s, c) => s + c.extracted, 0);
    // Errors, not "sampled minus extracted": a package that extracted cleanly with no kept
    // release is not measured, but it is not an error either.
    const errors = a.coverage.reduce((s, c) => s + c.extractErrors, 0);
    const rate = sampled ? errors / sampled : 0;
    lines.push(
      `## Sample coverage (${a.layer})`,
      "",
      `**${extracted}/${sampled} packages extracted · error rate ${(rate * 100).toFixed(2)}%**`,
      "",
      "| Ecosystem | Ranked by | Sampled | No package | Fetched | Fetch errors | Extracted | Extract errors |",
      "|---|---|---:|---:|---:|---:|---:|---:|",
      ...a.coverage.map(
        (c) =>
          `| ${eco.label(c.ecosystem)} | ${c.rankFrame} | ${c.sampled} | ${c.notPackages} | ${c.fetched} | ${c.fetchErrors} | ${c.extracted} | ${c.extractErrors} |`,
      ),
      "",
    );
  }
  return lines.join("\n");
}