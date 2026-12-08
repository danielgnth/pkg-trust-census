import { getPlugin } from "../../../adapters/index.ts";
import type { Coverage } from "../../../types.ts";
import { count } from "../../shared/util.ts";
import { isMeasured, type LayerInput } from "../input.ts";

/** Per ecosystem: how many sampled packages were fetched and measured, and how many failed. */
export function coverage(input: LayerInput): Coverage[] {
  return input.present.map((ecosystem) => {
    const mine = input.packages.filter((p) => p.ecosystem === ecosystem);
    return {
      ecosystem,
      rankFrame:
        input.layer === "random"
          ? "random"
          : (mine.find((p) => p.topRankFrame)?.topRankFrame ?? getPlugin(ecosystem).rankFrame),
      sampled: mine.length,
      notPackages: count(mine, (p) => p.notPackage !== null),
      fetched: count(mine, (p) => p.fetchError === null),
      fetchErrors: count(mine, (p) => p.fetchError !== null),
      extracted: count(mine, isMeasured),
      extractErrors: count(mine, (p) => p.extractError !== null),
    };
  });
}
