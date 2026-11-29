/**
 * Independent decoders for the encoded fields traces point into (`field#decoder.key`): a
 * structural RFC 5280 ASN.1 DER walk of Fulcio certificates, and base64 DSSE SLSA / in-toto
 * statements. Written separately from `src/core/wire.ts` so the verifier shares no code with
 * what it checks.
 */

import type { SourceClaim } from "../../types.ts";

interface Asn1Tlv {
  tag: number;
  body: Uint8Array;
  next: number;
}

function readTlv(buf: Uint8Array, offset: number): Asn1Tlv | null {
  if (offset >= buf.length) return null;
  const tag = buf[offset]!;
  const b1 = buf[offset + 1];
  if (b1 === undefined) return null;
  let len = 0;
  let start = offset + 2;
  if (b1 < 0x80) {
    len = b1;
  } else {
    const n = b1 & 0x7f;
    if (n === 0 || n > 4 || start + n > buf.length) return null;
    for (let i = 0; i < n; i++) len = (len << 8) | buf[start + i]!;
    start += n;
  }
  if (start + len > buf.length) return null;
  return { tag, body: buf.subarray(start, start + len), next: start + len };
}

function listChildren(seqBody: Uint8Array): Asn1Tlv[] {
  const out: Asn1Tlv[] = [];
  let pos = 0;
  while (pos < seqBody.length) {
    const node = readTlv(seqBody, pos);
    if (!node) break;
    out.push(node);
    pos = node.next;
  }
  return out;
}

function decodeOidDotted(oidBytes: Uint8Array): string {
  if (oidBytes.length === 0) return "";
  const arcs = [Math.floor(oidBytes[0]! / 40), oidBytes[0]! % 40];
  let val = 0;
  for (let i = 1; i < oidBytes.length; i++) {
    val = val * 128 + (oidBytes[i]! & 0x7f);
    if ((oidBytes[i]! & 0x80) === 0) {
      arcs.push(val);
      val = 0;
    }
  }
  return arcs.join(".");
}

/** Walks RFC 5280 Certificate -> TBSCertificate -> [3] Extensions structurally. */
function verifyDecodeFulcioCert(derBase64: string): SourceClaim | null {
  if (!derBase64) return null;
  let der: Uint8Array;
  try {
    der = Uint8Array.from(Buffer.from(derBase64, "base64"));
  } catch {
    return null;
  }
  const cert = readTlv(der, 0);
  if (!cert || cert.tag !== 0x30) return null;
  const tbs = readTlv(cert.body, 0);
  if (!tbs || tbs.tag !== 0x30) return null;

  const extExplicit = listChildren(tbs.body).find((c) => c.tag === 0xa3);
  if (!extExplicit) return { repository: null, commit: null, workflow: null };
  const extSeq = readTlv(extExplicit.body, 0);
  if (!extSeq || extSeq.tag !== 0x30) return { repository: null, commit: null, workflow: null };

  const byOid = new Map<string, string>();
  for (const ext of listChildren(extSeq.body)) {
    if (ext.tag !== 0x30) continue;
    const parts = listChildren(ext.body);
    const oidNode = parts.find((p) => p.tag === 0x06);
    const octNode = parts.find((p) => p.tag === 0x04);
    if (!oidNode || !octNode) continue;
    const oid = decodeOidDotted(oidNode.body);
    const inner = readTlv(octNode.body, 0);
    if (inner && inner.tag === 0x0c) {
      byOid.set(oid, new TextDecoder().decode(inner.body));
    }
  }

  return {
    repository: byOid.get("1.3.6.1.4.1.57264.1.12") ?? null,
    commit: byOid.get("1.3.6.1.4.1.57264.1.13") ?? null,
    workflow:
      byOid.get("1.3.6.1.4.1.57264.1.18") ?? byOid.get("1.3.6.1.4.1.57264.1.9") ?? null,
  };
}

function verifyDecodeSlsaPayload(payloadBase64: string): SourceClaim | null {
  if (!payloadBase64) return null;
  let doc: any;
  try {
    doc = JSON.parse(Buffer.from(payloadBase64, "base64").toString("utf8"));
  } catch {
    return null;
  }
  const pred = doc?.predicate;
  if (!pred || typeof pred !== "object") return null;

  const bd = pred.buildDefinition;
  const wf = bd?.externalParameters?.workflow;
  const dep = bd?.resolvedDependencies?.[0] ?? pred.materials?.[0];
  const cfg = pred.invocation?.configSource;
  const rawUri = dep?.uri ?? cfg?.uri;
  const cleanedUri =
    typeof rawUri === "string" ? rawUri.replace(/^git\+/, "").replace(/@[^@]*$/, "") : null;
  const commit = dep?.digest?.gitCommit ?? dep?.digest?.sha1 ?? cfg?.digest?.sha1 ?? null;
  const workflow = wf?.path
    ? `${wf.path}${wf.ref ? `@${wf.ref}` : ""}`
    : (cfg?.entryPoint ?? bd?.externalParameters?.entryPoint ?? null);

  return {
    repository: typeof wf?.repository === "string" ? wf.repository : cleanedUri,
    commit: typeof commit === "string" ? commit : null,
    workflow: typeof workflow === "string" ? workflow : null,
  };
}

function verifyDecodeInTotoStatement(b64: string): { predicateType: string | null } | null {
  if (!b64) return null;
  try {
    const obj = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
    return { predicateType: typeof obj?.predicateType === "string" ? obj.predicateType : null };
  } catch {
    return null;
  }
}

export const DECODERS: Record<string, (b64: string) => unknown> = {
  fulcio: verifyDecodeFulcioCert,
  slsa: verifyDecodeSlsaPayload,
  intoto: verifyDecodeInTotoStatement,
};
