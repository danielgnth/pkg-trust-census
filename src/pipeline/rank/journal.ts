/**
 * The random draw's journal (`data/names/<id>/<eco>-draw.jsonl`): every activity check made, so
 * a draw stopped part-way resumes without repeating a request.
 */

import { appendFile } from "node:fs/promises";
import type { Activity, DrawJournal } from "../../core/draw.ts";
import { writeFile } from "../shared/files.ts";

/**
 * The activity checks a draw has made, one JSON line each after a header naming the seed. A journal
 * written under another seed is started over.
 */
export async function openDrawJournal(path: string, seed: string): Promise<DrawJournal> {
  const known = new Map<string, Activity>();
  const file = Bun.file(path);
  const lines = (await file.exists()) ? (await file.text()).split("\n") : [];
  let header: { seed?: string } | null = null;
  try {
    header = lines[0] ? (JSON.parse(lines[0]) as { seed?: string }) : null;
  } catch {
    header = null;
  }
  if (header?.seed === seed) {
    for (const line of lines.slice(1)) {
      if (!line.trim()) continue;
      try {
        const { name, ...activity } = JSON.parse(line) as { name: string } & Activity;
        known.set(name, activity);
      } catch {
        // A truncated last line from an interrupted run: that check is made again.
      }
    }
  } else {
    await writeFile(path, JSON.stringify({ seed }) + "\n");
  }
  return {
    known,
    async add(entries) {
      if (entries.length === 0) return;
      for (const [name, a] of entries) known.set(name, a);
      await appendFile(path, entries.map(([name, a]) => JSON.stringify({ name, ...a }) + "\n").join(""));
    },
  };
}
