import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { PNG } from "pngjs";
import {
  AuthenticationRequestOrdinalVDXFObject, CrossChainDataRefKey, DataPacketRequestOrdinalVDXFObject, GenericRequest,
  RecipientConstraint, ResponseURI, UserDataRequestOrdinalVDXFObject, VdxfUniValue,
} from "verus-typescript-primitives";
import { readStoredResponse } from "./response-store.js";
import { askKeyProblems, getAsk } from "./asks.js";
import { OUT_DIR, VRSCTEST_SYSTEM_ID } from "./config.js";
import { decodePacket, EXPIRY_KEY, leafHashProblems, RECIPIENT_KEY, sha256 } from "./attestation.js";
import { DERIVED_KEYS, keyId, TEST_NAMESPACE } from "./keys.js";
import { listManifests, readHostedHex, type Manifest } from "./make.js";
import { PASS_KIND_KEY, parseAttestationType } from "./pass-format.js";
import { rpc, verusIdClient } from "./rpc.js";

const jsQR: (data: Uint8ClampedArray, w: number, h: number) => { data: string } | null = createRequire(import.meta.url)("jsqr").default;

export type CheckResult = { id: string; badCase: string; pass: boolean; reasons: string[]; notes: string[]; expected: Manifest["expected"]; asExpected: boolean };

const REQUIRED = ["ATTESTATION_NAME", "ATTESTATION_TYPE", "ATTESTATION_ID", "IDENTITY_ATTESTOR", "IDENTITY_ATTESTATION_RECIPIENT"] as const;

/** A good output must have no failure reason. A bad case must fail for exactly its intended reason and no other. */
export function judge(reasons: string[], expected: Manifest["expected"]): boolean {
  return expected.pass ? reasons.length === 0 : reasons.length === 1 && reasons[0] === expected.reason;
}

/** A verifier that throws or errors is a check failure, never a signature verdict. */
async function verdict(name: string, run: () => Promise<boolean>, reasons: string[], notes: string[]): Promise<boolean | null> {
  try { return await run(); } catch (e) { notes.push(`${name} threw: ${(e as Error).message}`); reasons.push(`verifier-error:${name}`); return null; }
}

async function verifyRequestSignature(req: GenericRequest, reasons: string[], notes: string[]) {
  if (!req.isSigned() || !req.signature) { reasons.push("request-unsigned"); return; }
  const signer = req.signature.identityID.toIAddress();
  const lib = await verdict("library", async () => !!(await (await verusIdClient()).verifyGenericRequest(req)), reasons, notes);
  const daemon = await verdict("daemon", async () => (await rpc("verifysignature", [{ address: signer, datahash: req.getRawDataSha256().toString("hex"), signature: req.signature!.signatureAsVch.toString("base64") }])).signaturestatus === "verified", reasons, notes);
  notes.push(`request signature: library=${lib} daemon=${daemon}`);
  if (lib === false || daemon === false) reasons.push("request-signature-invalid");
}

/**
 * Fetches the hosted data from the URL inside the deeplink. Any HTTP answer but 200 fails.
 * Only when the tool's own server is not running (connection refused) and the URL is the manifest's
 * own data URL does it read the local copy instead.
 */
export async function fetchHosted(url: string, m: Manifest, reasons: string[], notes: string[]): Promise<Buffer | null> {
  if (url !== m.dataUrl) { reasons.push("data-url-mismatch"); return null; }
  let res: Response;
  try { res = await fetch(url, { signal: AbortSignal.timeout(5000) }); }
  catch (e) {
    if (!isConnectionRefused(e)) { reasons.push("data-download-failed"); notes.push(`data download failed: ${(e as Error).message} (a timeout or network error never reads the local copy)`); return null; }
    const hex = readHostedHex(m.id);
    if (!hex) { reasons.push("data-download-failed"); return null; }
    notes.push("data read from local copy (server not reached)");
    return Buffer.from(hex.trim(), "hex");
  }
  if (res.status !== 200) { reasons.push("data-download-failed"); notes.push(`data URL answered HTTP ${res.status}, only a complete 200 answer passes`); return null; }
  try {
    const body = (await res.text()).trim();
    notes.push("data fetched over HTTP");
    return Buffer.from(body, "hex");
  } catch (e) { reasons.push("data-download-failed"); notes.push(`data body not complete: ${(e as Error).message}`); return null; }
}

/** Only a refused connection (the tool's own server is not running) may fall back to the local copy. */
export function isConnectionRefused(e: unknown): boolean {
  const code = (e as any)?.cause?.code ?? (e as any)?.code;
  return code === "ECONNREFUSED";
}

/** Keys of the newest good saved credential or pass of a template (the one a request is paired with), or null when none is saved. */
function pairedCredentialKeys(templateId: string): string[] | null {
  const m = listManifests().filter((x) => x.type === "offer" && x.template === templateId && x.badCase === "none").pop();
  const hex = m && readHostedHex(m.id);
  if (!hex) return null;
  try { return decodePacket(Buffer.from(hex.trim(), "hex")).leaves.map((l) => l.key); } catch { return null; }
}

/**
 * The response address of a data request: none when the manifest says none, else exactly one URI of the chosen
 * type whose URL is this output's own `/response/<id>` address. The recorded request ID and hash (what a response
 * must repeat) must equal the signed request's.
 */
export function responseUriProblems(req: GenericRequest, m: Manifest): string[] {
  const uris = req.hasResponseURIs() ? req.responseURIs ?? [] : [];
  const mode = m.response ?? "none";
  const out: string[] = [];
  if (m.requestHash !== undefined && m.requestHash !== req.getRawDataSha256().toString("hex")) out.push("request-hash-mismatch");
  if (m.requestID !== undefined && m.requestID !== req.requestID?.toIAddress()) out.push("request-id-mismatch");
  if (mode === "none") return uris.length ? [...out, "response-uri-unexpected"] : out;
  if (uris.length !== 1) return [...out, "response-uri-missing"];
  if (!uris[0].type.eq(mode === "post" ? ResponseURI.TYPE_POST : ResponseURI.TYPE_REDIRECT)) out.push("response-uri-type");
  if (uris[0].getUriString() !== m.responseUrl || !m.responseUrl?.endsWith(`/response/${m.id}`)) out.push("response-uri-mismatch");
  return out;
}

/** deeplink.txt and the decoded qr.png must both equal the manifest's deeplink. */
function checkFiles(m: Manifest, reasons: string[]): boolean {
  // The id becomes a path: it must match the id pattern and equal the directory the manifest was read from.
  if (typeof m.id !== "string" || !/^[a-z0-9-]+$/.test(m.id) || m.dir !== m.id) { reasons.push("manifest-id-invalid"); return false; }
  const dir = path.join(OUT_DIR, m.id);
  const file = path.join(dir, "deeplink.txt");
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== m.deeplink) reasons.push("deeplink-file-mismatch");
  let text: string | undefined;
  try {
    const png = PNG.sync.read(fs.readFileSync(path.join(dir, "qr.png")));
    text = jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data;
  } catch { /* unreadable PNG */ }
  if (text !== m.deeplink) reasons.push("qr-mismatch");
  return true;
}

/** Recomputes the MMR root from the hosted leaf bytes and salts with daemon signdata (a free signature, no transaction). */
async function recomputeRoot(issuer: string, decoded: ReturnType<typeof decodePacket>): Promise<string> {
  const mmrdata = decoded.mmr.dataDescriptors.map((d: any) => ({ serializedbase64: Buffer.from(d.objectdata).toString("base64") }));
  const mmrsalt = decoded.leaves.map((l) => l.salt);
  const r = await rpc<any>("signdata", [{ address: issuer, createmmr: true, mmrdata, mmrsalt }], 120_000);
  return r.mmrdescriptor.mmrroot.objectdata;
}

/** The issuer signature over the MMR root, by the library and the daemon, at the signature height. Pushes failure reasons. */
async function checkIssuerSignature(decoded: ReturnType<typeof decodePacket>, reasons: string[], notes: string[]): Promise<string> {
  const sig = decoded.signature;
  const sigB64 = sig.signatureAsVch.toString("base64");
  const root = Buffer.from(decoded.mmr.mmrRoot.objectdata).toString("hex");
  if (Buffer.from(decoded.mmr.mmrRoot.objectdata).reverse().toString("hex") !== sig.toJson().signaturehash) reasons.push("signature-hash-not-root");
  const daemon = await verdict("daemon", async () => (await rpc("verifysignature", [{ address: sig.identityID, datahash: root, signature: sigB64 }])).signaturestatus === "verified", reasons, notes);
  const lib = await verdict("library", async () => {
    const v = await verusIdClient();
    const info = await v.getSignatureInfo(sig.identityID, sigB64, VRSCTEST_SYSTEM_ID);
    return !!(await v.verifyHash(sig.identityID, sigB64, sig.getIdentityHash({ version: info.version, hash_type: info.hashtype, height: info.height }), undefined, VRSCTEST_SYSTEM_ID));
  }, reasons, notes);
  notes.push(`credential signature: library=${lib} daemon=${daemon}`);
  if (lib === false || daemon === false) reasons.push("credential-signature-invalid");
  return root;
}

/**
 * Proves one attestation packet (hosted data, or the credential inside a share response): the issuer signature
 * over the MMR root (library and daemon, at the signature height), the stored leaf hashes the way the wallet checks
 * them, the root re-computed with the daemon, signed keys, required labels, pass kind and expiry.
 * Pushes failure reasons; returns the decoded packet, or null when it cannot be parsed. The caller checks the recipient.
 */
export async function checkAttestation(bytes: Buffer, reasons: string[], notes: string[]): Promise<ReturnType<typeof decodePacket> | null> {
  let decoded: ReturnType<typeof decodePacket>;
  try { decoded = decodePacket(bytes); } catch (e) { reasons.push("attestation-unparseable"); notes.push((e as Error).message); return null; }
  const sig = decoded.signature;
  const root = await checkIssuerSignature(decoded, reasons, notes);

  const hashProblems = leafHashProblems(decoded.mmr);
  if (hashProblems.length) { reasons.push("leaf-hash-mismatch"); notes.push(...hashProblems); }
  const recomputed = await verdict("root", () => recomputeRoot(sig.identityID, decoded).then((r) => r === root), reasons, notes);
  if (recomputed === false) reasons.push("leaf-mismatch");
  if (decoded.leaves.some((l) => !l.keySigned)) reasons.push("leaf-key-not-signed");

  const leaf = (key: string) => decoded.leaves.find((l) => l.key === key)?.message;
  const missing = REQUIRED.filter((k) => leaf(keyId(k)) === undefined);
  if (missing.length) reasons.push(`missing-required-labels:${missing.join(",")}`);
  const type = parseAttestationType(leaf(keyId("ATTESTATION_TYPE")) ?? "");
  if (type?.kind === "pass" && leaf(keyId(PASS_KIND_KEY)) !== type.templateId) reasons.push("pass-kind-missing");
  const expiry = leaf(EXPIRY_KEY);
  if (!expiry || expiry < new Date().toISOString().slice(0, 10)) reasons.push("expired");
  notes.push(`leaves=${decoded.leaves.length} keysSigned=${decoded.leaves.every((l) => l.keySigned)} bytes=${bytes.length} photo=${decoded.leaves.some((l) => l.mimetype?.startsWith("image/")) ? "yes" : "no"}`);
  return decoded;
}

/**
 * Proves a PARTIAL_DATA credential (the shared leaves, the full hash vector and the issuer signature; contract section 4):
 * the issuer signature over the root, every shared leaf is a different entry of the hash vector, the MMR built from the
 * whole vector gives the root, and the shared keys are exactly the requested keys. It cannot re-compute the root
 * (it has not all the leaves), and it checks neither expiry nor required labels (the leaves are not shared).
 * A leaf with its key outside the signed bytes (a flat leaf, the shape Valu's issuer writes) is passed with a note.
 */
export async function checkPartialAttestation(bytes: Buffer, requestedKeys: string[], reasons: string[], notes: string[]): Promise<ReturnType<typeof decodePacket> | null> {
  let decoded: ReturnType<typeof decodePacket>;
  try { decoded = decodePacket(bytes); } catch (e) { reasons.push("attestation-unparseable"); notes.push((e as Error).message); return null; }
  await checkIssuerSignature(decoded, reasons, notes);
  const hashProblems = leafHashProblems(decoded.mmr, true);
  if (hashProblems.length) { reasons.push("leaf-hash-mismatch"); notes.push(...hashProblems); }
  const shared = decoded.leaves.map((l) => l.key);
  if (shared.length !== requestedKeys.length || requestedKeys.some((k) => !shared.includes(k)) || new Set(shared).size !== shared.length) {
    reasons.push("shared-keys-differ");
    notes.push(`shared keys ${shared.join(", ") || "none"}, requested ${requestedKeys.join(", ")}`);
  }
  if (decoded.leaves.some((l) => !l.keySigned)) notes.push("shared leaves are flat: the issuer signs their values, not their keys");
  notes.push(`shared leaves=${decoded.leaves.length} bytes=${bytes.length}`);
  return decoded;
}

export async function checkManifest(m: Manifest): Promise<CheckResult> {
  const reasons: string[] = []; const notes: string[] = [];
  const done = (): CheckResult => {
    const pass = reasons.length === 0;
    return { id: m.id, badCase: m.badCase, pass, reasons, notes, expected: m.expected, asExpected: judge(reasons, m.expected) };
  };
  if (!checkFiles(m, reasons)) return done();
  let req: GenericRequest;
  try { req = GenericRequest.fromWalletDeeplinkUri(m.deeplink); } catch (e) { reasons.push("deeplink-unparseable"); return done(); }
  if (!req.isTestnet()) reasons.push("not-testnet");
  if (req.toWalletDeeplinkUri() !== m.deeplink) reasons.push("deeplink-not-canonical");
  await verifyRequestSignature(req, reasons, notes);

  if (m.type === "ask") {
    const d = req.details[0];
    if (!(d instanceof UserDataRequestOrdinalVDXFObject) || !d.data.isValid()) { reasons.push("user-data-request-invalid"); return done(); }
    const search = d.data.searchDataKey.map((e) => Object.keys(e)[0]);
    const requested = d.data.hasRequestedKeys() ? d.data.requestedKeys ?? [] : [];
    notes.push(`UserDataRequest requestType=${d.data.requestType.toString()} dataType=${d.data.dataType.toString()} search=${search.length} requested=${requested.length} walletAccepts=${m.walletAccepts}`);
    const paired = pairedCredentialKeys(getAsk(m.template).matches);
    const problems = paired ? askKeyProblems(m.template, search, requested, paired) : [`no saved ${getAsk(m.template).matches} credential to pair with`];
    if (problems.length) { reasons.push("ask-keys-not-in-credential"); notes.push(...problems); }
    if (d.data.dataType.eqn(2) && requested.length === 0) reasons.push("partial-request-without-keys");
    if (!req.hasEncryptResponseToAddress() || !req.encryptResponseToAddress) reasons.push("no-encrypt-address");
    else if (!/^zs1[0-9a-z]+$/.test(req.encryptResponseToAddress.toAddressString())) reasons.push("encrypt-address-not-sapling");
    reasons.push(...responseUriProblems(req, m));
    notes.push(`response: ${m.response ?? "none"}${m.responseUrl ? ` to ${m.responseUrl}` : ""}`);
    const received = readStoredResponse(m.id);
    if (received) notes.push(`response received ${new Date(received.receivedAt).toISOString()} from ${received.signer?.name ?? "?"}: ${received.allPass ? "all checks pass" : "some checks fail"}`);
    return done();
  }

  const auth = req.details.find((d) => d instanceof AuthenticationRequestOrdinalVDXFObject) as AuthenticationRequestOrdinalVDXFObject | undefined;
  const packet = req.details.find((d) => d instanceof DataPacketRequestOrdinalVDXFObject) as DataPacketRequestOrdinalVDXFObject | undefined;
  const constraint = auth?.data.recipientConstraints?.find((c) => c.type === RecipientConstraint.REQUIRED_ID);
  const requiredRecipient = constraint?.identity.toIAddress();
  if (!packet) { reasons.push("no-data-packet"); return done(); }
  const uni = new VdxfUniValue(); uni.fromBuffer(Buffer.from((packet.data.signableObjects[0] as any).objectdata));
  const ref = (uni.values.find((v: any) => v[CrossChainDataRefKey.vdxfid]) as any)?.[CrossChainDataRefKey.vdxfid]?.ref;
  if (!ref?.url) { reasons.push("no-url-ref"); return done(); }

  const bytes = await fetchHosted(ref.url, m, reasons, notes);
  if (!bytes) return done();
  const actual = sha256(bytes);
  if (!actual.equals((ref.dataHash ?? ref.data_hash))) reasons.push("data-hash-mismatch");
  notes.push(`data hash: url=${Buffer.from((ref.dataHash ?? ref.data_hash)).toString("hex").slice(0, 16)}… recomputed=${actual.toString("hex").slice(0, 16)}…`);

  const decoded = await checkAttestation(bytes, reasons, notes);
  if (!decoded) return done();
  if (decoded.signature.identityID !== req.signature!.identityID.toIAddress()) notes.push("credential issuer differs from request signer");
  const recipientLeaf = decoded.leaves.find((l) => l.key === RECIPIENT_KEY())?.message;
  if (!requiredRecipient || recipientLeaf !== requiredRecipient || (m.recipient && requiredRecipient !== m.recipient)) reasons.push("recipient-mismatch");
  notes.push(`deeplinkChars=${m.deeplink.length}`);
  return done();
}

/** Re-derives every test-namespace key with the daemon. */
export async function checkDerivedKeys(): Promise<string[]> {
  const bad: string[] = [];
  for (const [name, id] of Object.entries(DERIVED_KEYS)) {
    const r = await rpc<{ vdxfid: string }>("getvdxfid", [`${TEST_NAMESPACE}.${name}`]);
    if (r.vdxfid !== id) bad.push(`${name}: table ${id} daemon ${r.vdxfid}`);
  }
  return bad;
}
