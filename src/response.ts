/**
 * Reads a share response (a signed GenericResponse the wallet sends to a request's response address)
 * and proves it: parse, binding to the request this tool made, the responder's signature, decryption of
 * the details, and each shared credential. The daemon calls sit behind `ResponseDaemon` (the system
 * boundary), so the parsing and binding logic is unit-tested without a daemon.
 */
import {
  DataDescriptor, DataDescriptorKey, DataDescriptorOrdinalVDXFObject, DataResponseOrdinalVDXFObject, EHashTypes, GenericRequest,
  GenericResponse, OrdinalVDXFObject, UserDataRequestOrdinalVDXFObject, VdxfUniValue,
} from "verus-typescript-primitives";
import { buildLeaves, RECIPIENT_KEY, type DecodedLeaf } from "./attestation.js";
import { askKeys } from "./asks.js";
import type { Manifest } from "./make.js";
import { STRESS_FIELDS, TEMPLATES } from "./templates.js";
import { DEFAULT_VISUALS } from "./visuals.js";
import { keyId } from "./keys.js";

/** pass: true = passed, false = failed, null = could not be checked (the detail says why). */
export type Check = { name: string; pass: boolean | null; detail?: string };
export type SharedField = { key: string; label: string; mimetype: string; value?: string; image?: string };
export type SharedCredential = { issuer: { address: string; name: string | null }; title?: string; checks: Check[]; fields: SharedField[] };
export type ResponseResult = {
  id: string; state: "received"; receivedAt: number; via: "post" | "redirect"; bytes: number;
  signer: { address: string; name: string | null } | null;
  encryption: "decrypted" | "not-encrypted" | "cannot-decrypt";
  checks: Check[]; credentials: SharedCredential[]; notes: string[]; allPass: boolean;
};

/** Credential checks the daemon does (signature, MMR); returns failure reasons (check.ts names) and the decoded leaves. */
export type CredentialVerdict = { reasons: string[]; notes: string[]; issuer: string | null; leaves: DecodedLeaf[] | null };

/** The daemon boundary. The live version is in response-live.ts. */
export type ResponseDaemon = {
  /** Daemon `verifysignature` of the response hash against the identity at the signature height. */
  verifySignature(identity: string, hashHex: string, signatureBase64: string): Promise<boolean>;
  /** verusid-ts-client verifyGenericResponse (the signature plus the createdAt time against the signature block). */
  verifyEnvelope(response: GenericResponse): Promise<boolean>;
  identityName(address: string): Promise<string | null>;
  /** Daemon `decryptdata` with the wallet's keys: returns the plaintext the descriptor's inner DataDescriptor holds. Throws when it cannot decrypt. */
  decrypt(descriptor: DataDescriptor): Promise<Buffer>;
  /** `requestedKeys`: set for a PARTIAL_DATA request. The credential is then proved as a partial share (check.ts checkPartialAttestation). */
  checkCredential(packet: Buffer, requestedKeys?: string[]): Promise<CredentialVerdict>;
};

export class ResponseRefused extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Parses the bytes the wallet sends (POST body, or the base64url redirect parameter decoded). */
export function parseResponse(bytes: Buffer): GenericResponse {
  if (!bytes.length) throw new ResponseRefused(400, "The response is empty.");
  const r = new GenericResponse();
  try {
    const end = r.fromBuffer(bytes, 0);
    if (end !== bytes.length) throw new Error(`${bytes.length - end} bytes after the response`);
  } catch (e) {
    throw new ResponseRefused(400, `This is not a readable GenericResponse: ${(e as Error).message}`);
  }
  return r;
}

/** The request a manifest holds, and its UserDataRequest detail. */
export function requestOf(m: Manifest): { request: GenericRequest; detail: UserDataRequestOrdinalVDXFObject | undefined } {
  const request = GenericRequest.fromWalletDeeplinkUri(m.deeplink);
  return { request, detail: request.details.find((d) => d instanceof UserDataRequestOrdinalVDXFObject) as UserDataRequestOrdinalVDXFObject | undefined };
}

/**
 * Does the response answer this request? The wallet (prepareGenericResponseForSigning.js) copies the request's
 * requestID and puts the SHA-256 of the request's raw data (no signature) in requestHash. Both are inside the
 * signed bytes, so a valid signature binds them.
 */
export function bindingChecks(response: GenericResponse, request: GenericRequest): Check[] {
  const wantId = request.requestID?.toIAddress();
  const gotId = response.hasRequestID() ? response.requestID?.toIAddress() : undefined;
  const wantHash = request.getRawDataSha256().toString("hex");
  const gotHash = response.hasRequestHash() ? Buffer.from(response.requestHash!).toString("hex") : undefined;
  const sha256 = response.requestHashType?.eqn?.(EHashTypes.HASH_SHA256) ?? false;
  return [
    { name: "Answers this request (request ID)", pass: gotId === wantId, detail: gotId === wantId ? wantId : `the response names ${gotId ?? "no request ID"}, this request is ${wantId}` },
    { name: "Answers this request (request hash)", pass: gotHash === wantHash && sha256, detail: gotHash === wantHash ? (sha256 ? "SHA-256 of the request matches" : "hash type is not SHA-256") : `the response names ${gotHash ? `${gotHash.slice(0, 16)}…` : "no request hash"}` },
    { name: "Testnet response", pass: response.isTestnet() },
  ];
}

/** Reads the details buffer back into detail objects (the wallet's GenericEnvelope.getDetailsBuffer shape). */
export function parseDetailsBuffer(buf: Buffer, multi: boolean): any[] {
  let offset = 0;
  let count = 1;
  if (multi) {
    const first = buf[0];
    if (first < 0xfd) { count = first; offset = 1; }
    else if (first === 0xfd) { count = buf.readUInt16LE(1); offset = 3; }
    else throw new Error("too many details");
  }
  const out: any[] = [];
  for (let i = 0; i < count; i++) {
    const ord = OrdinalVDXFObject.createFromBuffer(buf, offset, false);
    offset = ord.offset; out.push(ord.obj);
  }
  if (offset !== buf.length) throw new Error(`${buf.length - offset} bytes after the details`);
  return out;
}

/** The wallet encrypts VdxfUniValue[{DataDescriptor: {objectdata: details}}] (encryptDataDescriptor.js). Reads the inner bytes from that plaintext. */
export function innerDetailsFromPlaintext(plain: Buffer): Buffer {
  const uni = new VdxfUniValue(); uni.fromBuffer(plain);
  const inner = uni.values.find((v: any) => v[DataDescriptorKey.vdxfid])?.[DataDescriptorKey.vdxfid] as DataDescriptor | undefined;
  if (!inner) throw new Error("decrypted data holds no DataDescriptor");
  return Buffer.from(inner.objectdata);
}

let labels: Map<string, string> | undefined;
/** Field labels by key, from the templates; unknown keys show their i-address. */
export function fieldLabel(key: string): string {
  if (!labels) {
    labels = new Map();
    for (const t of TEMPLATES) {
      const leaves = buildLeaves({ template: t, fields: [...t.fields, ...STRESS_FIELDS], issuer: { address: "", fqn: "" }, recipientLeaf: "", issueDate: "", expiryDate: "", visuals: DEFAULT_VISUALS[t.id] }, "");
      for (const l of leaves) if (!labels.has(l.key)) labels.set(l.key, l.label);
    }
  }
  return labels.get(key) ?? key;
}

/** Check names for the failure reasons of checkAttestation (check.ts). */
const CREDENTIAL_CHECKS: [string, (r: string) => boolean][] = [
  ["Readable credential", (r) => r === "attestation-unparseable"],
  ["Issuer signature", (r) => r === "credential-signature-invalid" || r === "signature-hash-not-root" || r === "verifier-error:daemon" || r === "verifier-error:library"],
  ["Leaf hashes and MMR root", (r) => r === "leaf-hash-mismatch" || r === "leaf-mismatch" || r === "verifier-error:root"],
  ["Shared fields are the requested fields", (r) => r === "shared-keys-differ"],
  ["Field keys signed", (r) => r === "leaf-key-not-signed"],
  ["Required labels", (r) => r.startsWith("missing-required-labels") || r === "pass-kind-missing"],
  ["Not expired", (r) => r === "expired"],
];

/** A partial share cannot show these (the leaves are not shared), so they are not listed as passed. */
const NOT_FOR_PARTIAL = ["Field keys signed", "Required labels", "Not expired"];

function credentialChecks(v: CredentialVerdict, partial = false): Check[] {
  const checks = CREDENTIAL_CHECKS.filter(([name]) => partial ? !NOT_FOR_PARTIAL.includes(name) : name !== "Shared fields are the requested fields").map(([name, match]) => {
    const hit = v.reasons.filter(match);
    return { name, pass: hit.length === 0, ...(hit.length ? { detail: hit.join(", ") } : {}) };
  });
  const other = v.reasons.filter((r) => !CREDENTIAL_CHECKS.some(([, match]) => match(r)));
  if (other.length) checks.push({ name: "Other credential checks", pass: false, detail: other.join(", ") });
  return v.leaves ? checks : checks.slice(0, 1);
}

/**
 * Proves one share response against the request of manifest `m`. Throws ResponseRefused for bytes that are not
 * a GenericResponse (nothing is stored then). Every other problem is a failed check in the result.
 */
export async function verifyResponse(bytes: Buffer, m: Manifest, via: "post" | "redirect", daemon: ResponseDaemon, now = Date.now()): Promise<ResponseResult> {
  const response = parseResponse(bytes);
  const { request, detail } = requestOf(m);
  const checks: Check[] = [];
  const notes: string[] = [];

  let signer: ResponseResult["signer"] = null;
  if (!response.isSigned() || !response.signature) {
    checks.push({ name: "Signed by the responder", pass: false, detail: "the response has no signature" });
  } else {
    const address = response.signature.identityID.toIAddress();
    signer = { address, name: await daemon.identityName(address).catch(() => null) };
    const sig = response.signature.signatureAsVch.toString("base64");
    const run = async (f: () => Promise<boolean>) => { try { return await f(); } catch (e) { notes.push((e as Error).message); return null; } };
    const d = await run(() => daemon.verifySignature(address, response.getRawDataSha256().toString("hex"), sig));
    const lib = await run(() => daemon.verifyEnvelope(response));
    const why = (r: boolean | null, who: string, bad: string) => (r === null ? `${who} could not check it` : r ? undefined : bad);
    checks.push({ name: "Signature (daemon, identity at the signature height)", pass: d, detail: why(d, "the daemon", "the signature does not verify for this identity") });
    checks.push({ name: "Signature and time (verusid-ts-client)", pass: lib, detail: why(lib, "the library", "the signature does not verify, or the response time is too far from the signature block time") });
  }
  checks.push(...bindingChecks(response, request));

  let details: any[] | null = response.details ?? [];
  let encryption: ResponseResult["encryption"] = "not-encrypted";
  if (response.detailsAreEncrypted()) {
    try {
      const desc = response.details?.length === 1 ? response.details[0] : undefined;
      if (!(desc instanceof DataDescriptorOrdinalVDXFObject) || !desc.data.hasEncryptedData()) throw new Error("the encrypted details are not one encrypted DataDescriptor");
      details = parseDetailsBuffer(await daemon.decrypt(desc.data), response.hasMultiDetails());
      encryption = "decrypted";
      checks.push({ name: "Details decrypted", pass: true, detail: `with the daemon wallet's key for ${m.encryptTo ?? "the request's address"}` });
    } catch (e) {
      details = null; encryption = "cannot-decrypt";
      checks.push({ name: "Details decrypted", pass: null, detail: `This tool cannot decrypt the details: ${(e as Error).message}. The daemon wallet must hold the key of ${m.encryptTo ?? "the request's encryption address"}. The signature and binding checks above still hold.` });
    }
  } else if (request.hasEncryptResponseToAddress()) {
    checks.push({ name: "Details encrypted as the request asks", pass: false, detail: "the request names an encryption address, but the details are plain" });
  }

  const credentials: SharedCredential[] = [];
  if (details) {
    const answers = details.filter((d) => d instanceof DataResponseOrdinalVDXFObject) as DataResponseOrdinalVDXFObject[];
    if (!answers.length) checks.push({ name: "Shares a credential", pass: false, detail: `the details hold no DataResponse (${details.length} details)` });
    const wantDetailId = (detail?.data as any)?.requestID?.toIAddress();
    const { search, requested } = askKeys(m.template, m.dataType ?? "FULL_DATA");
    const partial = m.dataType === "PARTIAL_DATA";
    for (const a of answers) {
      const data = (a.data as any).data as DataDescriptor;
      const packet = data instanceof DataDescriptor ? data.toBuffer() : Buffer.alloc(0);
      const v = await daemon.checkCredential(packet, partial ? requested : undefined);
      const cc = credentialChecks(v, partial);
      const gotDetailId = (a.data as any).requestID?.toIAddress();
      cc.unshift({ name: "Answers the data request (detail request ID)", pass: gotDetailId === wantDetailId, detail: gotDetailId === wantDetailId ? undefined : `names ${gotDetailId ?? "no request ID"}, the data request is ${wantDetailId}` });
      if (v.leaves) {
        const recipient = v.leaves.find((l) => l.key === RECIPIENT_KEY())?.message;
        // A partial share holds the recipient leaf only when the request asks for it.
        if (!partial || requested.includes(RECIPIENT_KEY())) cc.push({ name: "Issued to the signer", pass: !!signer && recipient === signer.address, detail: recipient === signer?.address ? undefined : `issued to ${recipient ?? "nobody"}` });
        const have = new Set(v.leaves.map((l) => l.key));
        const missing = (partial ? requested : search).filter((k) => !have.has(k));
        cc.push({ name: "Has the requested keys", pass: missing.length === 0, detail: missing.length ? `missing ${missing.map(fieldLabel).join(", ")}` : undefined });
      }
      notes.push(...v.notes);
      credentials.push({
        issuer: { address: v.issuer ?? "", name: v.issuer ? await daemon.identityName(v.issuer).catch(() => null) : null },
        title: v.leaves?.find((l) => l.key === keyId("ATTESTATION_NAME"))?.message,
        checks: cc,
        fields: (v.leaves ?? []).map((l) => ({
          key: l.key, label: fieldLabel(l.key), mimetype: l.mimetype,
          ...(l.message !== undefined ? { value: l.message } : {}),
          ...(l.data && /^image\/(png|jpeg|gif|webp)$/.test(l.mimetype) ? { image: `data:${l.mimetype};base64,${l.data}` } : l.data ? { value: `${l.bytes} bytes (${l.mimetype})` } : {}),
        })),
      });
    }
  }
  const all = [...checks, ...credentials.flatMap((c) => c.checks)];
  return {
    id: m.id, state: "received", receivedAt: now, via, bytes: bytes.length, signer, encryption, checks, credentials, notes,
    allPass: all.every((c) => c.pass === true) && credentials.length > 0,
  };
}
