import {
  AuthenticationRequestOrdinalVDXFObject, CrossChainDataRefKey, DataPacketRequestOrdinalVDXFObject, GenericRequest,
  RecipientConstraint, UserDataRequestOrdinalVDXFObject, VdxfUniValue,
} from "verus-typescript-primitives";
import { VRSCTEST_SYSTEM_ID } from "./config.js";
import { decodePacket, EXPIRY_KEY, RECIPIENT_KEY, sha256 } from "./attestation.js";
import { DERIVED_KEYS, keyId, TEST_NAMESPACE } from "./keys.js";
import { readHostedHex, type Manifest } from "./make.js";
import { rpc } from "./rpc.js";
import { verusId } from "./verus.js";

export type CheckResult = { id: string; badCase: string; pass: boolean; reasons: string[]; notes: string[]; expected: Manifest["expected"]; asExpected: boolean };

const REQUIRED = ["ATTESTATION_NAME", "ATTESTATION_TYPE", "ATTESTATION_ID", "IDENTITY_ATTESTOR", "IDENTITY_ATTESTATION_RECIPIENT"] as const;

async function verifyRequestSignature(req: GenericRequest, reasons: string[], notes: string[]) {
  if (!req.isSigned() || !req.signature) { reasons.push("request-unsigned"); return; }
  const signer = req.signature.identityID.toIAddress();
  const lib = await verusId().verifyGenericRequest(req).catch((e: Error) => { notes.push(`library request check threw: ${e.message}`); return false; });
  const daemon = await rpc("verifysignature", [{ address: signer, datahash: req.getRawDataSha256().toString("hex"), signature: req.signature.signatureAsVch.toString("base64") }]);
  notes.push(`request signature: library=${lib ? "valid" : "INVALID"} daemon=${daemon.signaturestatus}`);
  if (!lib || daemon.signaturestatus !== "verified") reasons.push("request-signature-invalid");
}

async function fetchHosted(url: string, id: string, notes: string[]): Promise<Buffer | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (res.ok) { notes.push("data fetched over HTTP"); return Buffer.from((await res.text()).trim(), "hex"); }
  } catch { /* server not running: fall back to the local copy */ }
  const hex = readHostedHex(id);
  if (hex) notes.push("data read from local copy (server not reached)");
  return hex ? Buffer.from(hex.trim(), "hex") : null;
}

/** Recomputes the MMR root from the hosted leaves and salts with daemon signdata (a free signature, no transaction). */
async function recomputeRoot(issuer: string, decoded: ReturnType<typeof decodePacket>): Promise<string> {
  const mmrdata = decoded.mmr.dataDescriptors.map((d: any) => {
    const j = d.toJson();
    return j.objectdata?.message !== undefined
      ? { flags: 0, label: j.label, mimetype: j.mimetype, message: j.objectdata.message }
      : { flags: 0, label: j.label, mimetype: j.mimetype, serializedbase64: Buffer.from(d.objectdata).toString("base64") };
  });
  const mmrsalt = decoded.leaves.map((l) => l.salt);
  const r = await rpc<any>("signdata", [{ address: issuer, createmmr: true, mmrdata, mmrsalt }], 120_000);
  return r.mmrdescriptor.mmrroot.objectdata;
}

export async function checkManifest(m: Manifest): Promise<CheckResult> {
  const reasons: string[] = []; const notes: string[] = [];
  const done = (): CheckResult => {
    const pass = reasons.length === 0;
    const asExpected = pass === m.expected.pass && (pass || reasons.includes(m.expected.reason!));
    return { id: m.id, badCase: m.badCase, pass, reasons, notes, expected: m.expected, asExpected };
  };
  let req: GenericRequest;
  try { req = GenericRequest.fromWalletDeeplinkUri(m.deeplink); } catch (e) { reasons.push("deeplink-unparseable"); return done(); }
  if (!req.isTestnet()) reasons.push("not-testnet");
  if (req.toWalletDeeplinkUri() !== m.deeplink) reasons.push("deeplink-not-canonical");
  await verifyRequestSignature(req, reasons, notes);

  if (m.type === "ask") {
    const d = req.details[0];
    if (!(d instanceof UserDataRequestOrdinalVDXFObject) || !d.data.isValid()) reasons.push("user-data-request-invalid");
    else notes.push(`UserDataRequest requestType=${d.data.requestType.toString()} dataType=${d.data.dataType.toString()} keys=${d.data.searchDataKey.length}`);
    if (!req.hasEncryptResponseToAddress()) notes.push("no encryptResponseToAddress");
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

  const bytes = await fetchHosted(ref.url, m.id, notes);
  if (!bytes) { reasons.push("data-unavailable"); return done(); }
  const actual = sha256(bytes);
  if (!actual.equals((ref.dataHash ?? ref.data_hash))) reasons.push("data-hash-mismatch");
  notes.push(`data hash: url=${Buffer.from((ref.dataHash ?? ref.data_hash)).toString("hex").slice(0, 16)}… recomputed=${actual.toString("hex").slice(0, 16)}…`);

  const decoded = decodePacket(bytes);
  const sig = decoded.signature;
  const sigB64 = sig.signatureAsVch.toString("base64");
  const root = Buffer.from(decoded.mmr.mmrRoot.objectdata).toString("hex");
  const daemon = await rpc("verifysignature", [{ address: sig.identityID, datahash: root, signature: sigB64 }]).catch((e: Error) => ({ signaturestatus: `error: ${e.message}` }));
  let lib = false;
  try {
    const v = verusId();
    const info = await v.getSignatureInfo(sig.identityID, sigB64, VRSCTEST_SYSTEM_ID);
    lib = await v.verifyHash(sig.identityID, sigB64, sig.getIdentityHash({ version: info.version, hash_type: info.hashtype, height: info.height }), undefined, VRSCTEST_SYSTEM_ID);
  } catch (e) { notes.push(`library credential check threw: ${(e as Error).message}`); }
  notes.push(`credential signature: library=${lib ? "valid" : "INVALID"} daemon=${daemon.signaturestatus}`);
  if (!lib || daemon.signaturestatus !== "verified") reasons.push("credential-signature-invalid");
  if (sig.identityID !== req.signature!.identityID.toIAddress()) notes.push("credential issuer differs from request signer");

  const recomputed = await recomputeRoot(sig.identityID, decoded);
  if (recomputed !== root) reasons.push("leaf-mismatch");

  const leaf = (key: string) => decoded.leaves.find((l) => l.key === key)?.message;
  const missing = REQUIRED.filter((k) => leaf(keyId(k)) === undefined);
  if (missing.length) reasons.push(`missing-required-labels:${missing.join(",")}`);
  const recipientLeaf = leaf(RECIPIENT_KEY());
  if (!requiredRecipient || recipientLeaf !== requiredRecipient || (m.recipient && recipientLeaf !== m.recipient)) reasons.push("recipient-mismatch");
  const expiry = leaf(EXPIRY_KEY);
  if (!expiry || expiry < new Date().toISOString().slice(0, 10)) reasons.push("expired");
  notes.push(`leaves=${decoded.leaves.length} bytes=${bytes.length} deeplinkChars=${m.deeplink.length} photo=${decoded.leaves.some((l) => l.mimetype?.startsWith("image/")) ? "yes" : "no"}`);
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
