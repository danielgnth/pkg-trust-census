/**
 * `fetch-errors.json`: the packages whose responses could not be fetched, keyed by
 * `<ecosystem>/<package>`. Written by `fetch`, read by `extract` into `PackageRecord.fetchError`.
 */

import { readJsonIfExists } from "./files.ts";
import { fetchErrorsPath } from "./paths.ts";

export type FetchErrors = Record<string, string>;

export async function loadFetchErrors(snapshotId: string): Promise<FetchErrors> {
  return (await readJsonIfExists<FetchErrors>(fetchErrorsPath(snapshotId))) ?? {};
}
