/**
 * Resolving a trace's `field` (`versions["1.0.0"].dist.signatures[0]`, `$httpStatus`, `$body`,
 * or `outer#decoder.key`) against the verifier's own parse of the cached response.
 */

import type Ajv2020 from "ajv/dist/2020.js";
import type { ValidateFunction } from "ajv/dist/2020.js";
import { DECODERS } from "./decoders.ts";

/**
 * Splits `outer#decoder.key` at the first `#` outside a quoted `["..."]` key (a version key
 * such as `["1.0.0#dev"]` may contain one). Without a decoder suffix, `decoder` is null.
 */
export function splitDecoder(fieldExpr: string): { outer: string; decoder: string | null } {
  let quoted = false;
  for (let i = 0; i < fieldExpr.length; i++) {
    const c = fieldExpr[i];
    if (quoted && c === "\\") i++;
    else if (c === '"') quoted = !quoted;
    else if (c === "#" && !quoted) return { outer: fieldExpr.slice(0, i), decoder: fieldExpr.slice(i + 1) };
  }
  return { outer: fieldExpr, decoder: null };
}

/** Parses a `FieldTrace.field` path; throws on a malformed one (an unclosed bracket or quote). */
export function parseFieldPathSegments(pathStr: string): Array<string | number> {
  const segments: Array<string | number> = [];
  let i = 0;
  while (i < pathStr.length) {
    if (pathStr[i] === ".") {
      i++;
      continue;
    }
    if (pathStr[i] === "[") {
      if (pathStr[i + 1] === '"') {
        let end = i + 2;
        while (end < pathStr.length) {
          if (pathStr[end] === "\\") {
            end += 2;
            continue;
          }
          if (pathStr[end] === '"') break;
          end++;
        }
        if (pathStr[end + 1] !== "]") throw new Error(`malformed field path: ${pathStr}`);
        const jsonLiteral = pathStr.slice(i + 1, end + 1);
        segments.push(JSON.parse(jsonLiteral) as string);
        i = end + 2;
      } else {
        const close = pathStr.indexOf("]", i + 1);
        const index = close === -1 ? "" : pathStr.slice(i + 1, close);
        if (!/^\d+$/.test(index)) throw new Error(`malformed field path: ${pathStr}`);
        segments.push(Number(index));
        i = close + 1;
      }
    } else {
      let end = i;
      while (end < pathStr.length && pathStr[end] !== "." && pathStr[end] !== "[") end++;
      segments.push(pathStr.slice(i, end));
      i = end;
    }
  }
  return segments;
}

export function resolveFieldIndependent(
  parsedData: unknown,
  httpStatus: number,
  fieldExpr: string,
  endpointId: string,
  decoderValidators: ReadonlyMap<string, ValidateFunction>,
  ajv: Ajv2020,
  pushErr: (msg: string) => void,
  onDecodedValidated: () => void,
): unknown {
  if (fieldExpr === "$httpStatus") return httpStatus;
  if (fieldExpr === "$body") return parsedData ?? null;

  const { outer, decoder: subSpec } = splitDecoder(fieldExpr);
  let segments: Array<string | number>;
  try {
    segments = parseFieldPathSegments(outer);
  } catch (err) {
    pushErr(`${endpointId}: ${(err as Error).message}`);
    return null;
  }
  let cur: unknown = parsedData;
  for (const seg of segments) {
    if (cur == null || typeof cur !== "object") {
      cur = undefined;
      break;
    }
    // Own properties only: `constructor` or `__proto__` must not resolve to Object.prototype.
    cur = Object.hasOwn(cur, seg) ? (cur as Record<string | number, unknown>)[seg] : undefined;
  }

  if (subSpec === null) {
    return cur === undefined ? null : cur;
  }

  const dotIdx = subSpec.indexOf(".");
  if (dotIdx <= 0 || dotIdx === subSpec.length - 1) {
    pushErr(`malformed decoder field '${fieldExpr}' (expected outer#decoder.key)`);
    return null;
  }
  const decoderName = subSpec.slice(0, dotIdx);
  const subKey = subSpec.slice(dotIdx + 1);
  const decodeFn = DECODERS[decoderName];
  if (!decodeFn) {
    pushErr(`unknown decoder '${decoderName}' in field '${fieldExpr}'`);
    return null;
  }
  const decVal = decoderValidators.get(`${endpointId}#${decoderName}`);
  if (!decVal) {
    pushErr(`missing schema in endpoints.schema.json for decoder ${endpointId}#${decoderName}`);
    return null;
  }
  if (typeof cur !== "string") return null;
  const decoded = decodeFn(cur);
  if (decoded !== null) {
    if (!decVal(decoded)) {
      pushErr(`AJV decoder validation failed on ${endpointId}#${decoderName}: ${ajv.errorsText(decVal.errors)}`);
    } else {
      onDecodedValidated();
    }
  }
  if (!decoded || typeof decoded !== "object") return null;
  return (decoded as Record<string, unknown>)[subKey] ?? null;
}
