/** Plug-in metadata copied into `aggregate.json` (`ecosystems[]`) for code outside `src/`. */

import { getPlugin } from "../../adapters/index.ts";
import type { RegistryPlugin } from "../../adapters/types.ts";
import type { EcosystemId, EcosystemMeta } from "../../types.ts";

export function ecosystemMeta(plugin: RegistryPlugin): EcosystemMeta {
  return {
    id: plugin.id,
    label: plugin.label,
    hasUpload: plugin.hasUpload,
    hasSigning: plugin.hasSigning,
    rankFrame: plugin.rankFrame,
    signals: structuredClone(plugin.signalMeta) as EcosystemMeta["signals"],
    launches: plugin.launches.map((l) => ({ ...l })),
    trustHistory: { ...plugin.trustHistory },
    depsdev: plugin.depsdev ? { ...plugin.depsdev } : null,
  };
}

export const metaFor = (ids: readonly EcosystemId[]): EcosystemMeta[] => ids.map((e) => ecosystemMeta(getPlugin(e)));
