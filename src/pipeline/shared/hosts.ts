/**
 * Collects the per-host pacing that every registry plug-in and external
 * provider declares next to the code that talks to those hosts. `HttpClient` itself knows no
 * hosts; every live stage builds its client with `hostPolicies()`.
 */

import { allPlugins } from "../../adapters/index.ts";
import { DEPSDEV_HOSTS } from "../../providers/depsdev.ts";
import { ECOSYSTEMS_MS_HOSTS } from "../../providers/ecosystems-ms.ts";
import type { HostPolicy } from "../../types.ts";

/** Merges every declared host policy; a host declared twice gets the stricter of the two. */
export function hostPolicies(): Record<string, HostPolicy> {
  const out: Record<string, HostPolicy> = {};
  const declared = [
    ...allPlugins().map((p) => p.hosts),
    ECOSYSTEMS_MS_HOSTS,
    DEPSDEV_HOSTS,
  ];
  for (const hosts of declared) {
    for (const [host, policy] of Object.entries(hosts)) {
      const prev = out[host];
      out[host] = prev
        ? { rps: Math.min(prev.rps, policy.rps), concurrency: Math.min(prev.concurrency, policy.concurrency) }
        : { ...policy };
    }
  }
  return out;
}
