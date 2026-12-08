/**
 * Microkernel plug-in registry. Importing this module also registers every schema exported to
 * `endpoints.schema.json`: the 7 plug-ins' `endpoints.ts` (through their `index.ts`) and both
 * providers' declarations (`providers/ecosystems-ms.ts`, `providers/depsdev.ts`, which do no I/O).
 */

import "../providers/depsdev.ts";
import "../providers/ecosystems-ms.ts";

import { ECOSYSTEMS, type EcosystemId } from "../types.ts";
import { cratesPlugin } from "./crates/index.ts";
import { goPlugin } from "./go/index.ts";
import { mavenPlugin } from "./maven/index.ts";
import { npmPlugin } from "./npm/index.ts";
import { packagistPlugin } from "./packagist/index.ts";
import { pypiPlugin } from "./pypi/index.ts";
import { rubygemsPlugin } from "./rubygems/index.ts";
import type { RegistryPlugin } from "./types.ts";

const PLUGINS: Record<EcosystemId, RegistryPlugin<any>> = {
  pypi: pypiPlugin,
  npm: npmPlugin,
  crates: cratesPlugin,
  rubygems: rubygemsPlugin,
  go: goPlugin,
  maven: mavenPlugin,
  packagist: packagistPlugin,
};

export function getPlugin(id: EcosystemId): RegistryPlugin<any> {
  return PLUGINS[id];
}

export function allPlugins(): RegistryPlugin<any>[] {
  return ECOSYSTEMS.map((id) => PLUGINS[id]);
}
