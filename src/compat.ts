/**
 * Compatibility check: reads every generated output with the library versions the wallet has
 * installed (~/dev/valu-wallet/node_modules) and reports anything the older version cannot read
 * or reads differently. Read-only towards the wallet checkout.
 */
import fs from "node:fs";
import path from "node:path";
import * as NEW from "verus-typescript-primitives";
import { decodePacket } from "./attestation.js";
import { walletAccepts } from "./asks.js";
import { listManifests, readHostedHex, type Manifest } from "./make.js";
import { verusIdClient } from "./rpc.js";
import { loadWalletFile, WALLET, walletRequire } from "./wallet-code.js";

const OLD: typeof NEW = walletRequire("verus-typescript-primitives");
const V = "src/utils/deeplink/validator";

/**
 * Runs the wallet's own validator files on the request (parsed with the wallet's library) and, for an
 * offer, the wallet's own MMR leaf-hash check on the hosted attestation. Returns "accept" or "reject: <why>".
 */
function walletVerdict(old: any, m: Manifest): string {
  // A validator file that cannot be read or loaded is a failure of the check, never a verdict: this throws to the caller.
  const grouping = loadWalletFile(`${V}/allowedGenericRequestGroupings`);
  const userData = loadWalletFile(`${V}/userDataRequestValidator`);
  const dataPacket = loadWalletFile(`${V}/dataPacketRequestValidator`);
  const auth = loadWalletFile(`${V}/authenticationRequestValidator`);
  const mmrCheck = loadWalletFile("src/utils/attestations/validateMmr");
  try {
    grouping.validateGenericRequestGroupings(old.details);
    old.details.forEach((d: any, i: number) => {
      if (d instanceof OLD.UserDataRequestOrdinalVDXFObject) userData.validateUserDataRequestVDXFObject(old, i);
      else if (d instanceof OLD.DataPacketRequestOrdinalVDXFObject) dataPacket.validateDataPacketRequestVDXFObject(old, i);
      else if (d instanceof OLD.AuthenticationRequestOrdinalVDXFObject) auth.validateAuthenticationRequestVDXFObject(old, i);
      else throw new Error(`no wallet validator run for detail ${i}`);
    });
    if (m.type === "offer") {
      const hex = readHostedHex(m.id);
      if (!hex) throw new Error("hosted data missing");
      const { mmr } = decodePacket(Buffer.from(hex, "hex"), OLD);
      if (!mmrCheck.validateMMRfromMmrDatadescriptor(mmr)) throw new Error("wallet validateMmr: root mismatch");
    }
    return "accept";
  } catch (e) {
    // A crash inside a validator (bug, missing function) is a run error, not a rejection.
    if (e instanceof TypeError || e instanceof ReferenceError || e instanceof SyntaxError) throw new Error(`wallet validator failed to run: ${e.message}`);
    return `reject: ${(e as Error).message}`;
  }
}

/**
 * Where the wallet sends its response for this request: the wallet's own responseUriOf (shareResponse.js: POST
 * first, else redirect) when the checkout has the credential redesign, else the same rule written here.
 */
function walletResponseUri(old: any): { pick: any; how: string } {
  const file = "src/redesign/credentials/shareResponse";
  if (fs.existsSync(path.join(WALLET, `${file}.js`))) return { pick: loadWalletFile(file).responseUriOf(old), how: "wallet shareResponse.js" };
  const list = old.responseURIs ?? [];
  const pick = list.find((u: any) => u.type.eq(OLD.ResponseURI.TYPE_POST)) ?? list.find((u: any) => u.type.eq(OLD.ResponseURI.TYPE_REDIRECT)) ?? null;
  return { pick, how: "rule of shareResponse.js; this checkout has no shareResponse.js" };
}

function lockPin(name: string): string {
  const lock = fs.readFileSync(path.join(WALLET, "pnpm-lock.yaml"), "utf8");
  return new RegExp(`${name}@https://codeload.github.com/VerusCoin/${name}/tar.gz/([0-9a-f]{7})`).exec(lock)?.[1] ?? "unknown";
}

async function compare(m: Manifest, oldClient: any): Promise<string[]> {
  const issues: string[] = [];
  const fresh = NEW.GenericRequest.fromWalletDeeplinkUri(m.deeplink);
  let old: any;
  try { old = OLD.GenericRequest.fromWalletDeeplinkUri(m.deeplink); } catch (e) { return [`old library cannot parse the deeplink: ${(e as Error).message}`]; }
  if (!old.toBuffer().equals(fresh.toBuffer())) issues.push("request bytes differ after old-library round trip");
  if (old.toWalletDeeplinkUri() !== m.deeplink) issues.push("old library re-encodes a different deeplink");
  if (!old.getRawDataSha256().equals(fresh.getRawDataSha256())) issues.push("old library computes a different request hash");
  const toJson = (r: any): { ok: string } | { err: string } => { try { return { ok: JSON.stringify(r.toJson()) }; } catch (e) { return { err: (e as Error).message }; } };
  const oj = toJson(old); const nj = toJson(fresh);
  if ("err" in oj && "err" in nj && oj.err === nj.err) issues.push(`NOTE both versions: GenericRequest.toJson() throws "${oj.err}" (binary and deeplink round trips are unaffected)`);
  else if ("err" in oj || "err" in nj) issues.push(`toJson() throws in only one version: old=${"err" in oj ? oj.err : "ok"} new=${"err" in nj ? nj.err : "ok"}`);
  else if (oj.ok !== nj.ok) issues.push("request JSON (toJson) differs between versions");
  const oldSigOk = await oldClient.verifyGenericRequest(old).catch((e: Error) => { issues.push(`old verusid-ts-client threw on verifyGenericRequest: ${e.message}`); return null; });
  if (oldSigOk === false) issues.push("old verusid-ts-client says the request signature is invalid");

  const verdict = walletVerdict(old, m);
  // The rule decides, not the flag saved with an older output (older outputs were made when the wallet accepted less).
  const want = m.type === "ask" ? walletAccepts({ requestType: m.requestType ?? "CREDENTIAL", dataType: m.dataType ?? "FULL_DATA" }) : true;
  issues.push(`${(verdict === "accept") === want ? "WALLET" : "WALLET-UNEXPECTED"} validators: ${verdict} (expected ${want ? "accept" : "reject"})`);

  if (m.type === "ask") {
    if (!(old.details[0] instanceof OLD.UserDataRequestOrdinalVDXFObject)) issues.push("old library does not read the detail as a UserDataRequest");
    const uris = (r: any) => (r.hasResponseURIs() ? r.responseURIs ?? [] : []).map((u: any) => `${u.type.toString()} ${u.getUriString()}`);
    if (JSON.stringify(uris(old)) !== JSON.stringify(uris(fresh))) issues.push("old library reads different response URIs");
    const { pick, how } = walletResponseUri(old);
    const got = pick ? (pick.type.eq(OLD.ResponseURI.TYPE_POST) ? "post" : "redirect") : "none";
    const want = m.response ?? "none";
    const ok = got === want && (!pick || pick.getUriString() === m.responseUrl);
    issues.push(`${ok ? "WALLET" : "WALLET-UNEXPECTED"} response delivery (${how}): ${got}${pick ? ` to ${pick.getUriString()}` : ""} (expected ${want})`);
    return issues;
  }

  const packet = old.details.find((d: any) => d instanceof OLD.DataPacketRequestOrdinalVDXFObject);
  if (!packet) return [...issues, "old library finds no Data Packet detail"];
  const uni = new OLD.VdxfUniValue(); uni.fromBuffer(Buffer.from(packet.data.signableObjects[0].objectdata));
  const ref = (uni.values.find((v: any) => v[OLD.CrossChainDataRefKey.vdxfid]) as any)?.[OLD.CrossChainDataRefKey.vdxfid]?.ref;
  const oldHash = ref?.data_hash ?? ref?.dataHash;
  if (!ref?.url) issues.push("old library finds no URL in the Data Packet");
  else if (ref.url !== m.dataUrl) issues.push("old library reads a different URL");
  if (!oldHash || Buffer.from(oldHash).toString("hex") !== m.dataHash) issues.push(`old library reads a different data hash (wallet code reads urlRef.data_hash; present=${ref?.data_hash !== undefined})`);
  const flagsOld = packet.data.flags.toString(); const flagsNew = (fresh.details.find((d) => d instanceof NEW.DataPacketRequestOrdinalVDXFObject) as any).data.flags.toString();
  if (flagsOld !== flagsNew) issues.push(`Data Packet flags differ: old=${flagsOld} new=${flagsNew}`);

  const hex = readHostedHex(m.id);
  if (!hex) return [...issues, "hosted data missing"];
  const bytes = Buffer.from(hex, "hex");
  let a, b;
  try { a = decodePacket(bytes); b = decodePacket(bytes, OLD); } catch (e) { return [...issues, `old library cannot parse the hosted attestation: ${(e as Error).message}`]; }
  if (JSON.stringify(a.leaves) !== JSON.stringify(b.leaves)) issues.push("old library reads different attestation leaves");
  const stored = (x: any) => Buffer.concat([x.mmr.toBuffer(), x.signature.toBuffer()]).toString("hex");
  if (stored(a) !== stored(b)) issues.push("stored attestation bytes (MMR + signature, serializedAttestation.js format) differ between versions");
  if (JSON.stringify(a.mmr.toJson()) !== JSON.stringify(b.mmr.toJson())) issues.push("MMRDescriptor JSON differs between versions");
  if (JSON.stringify(a.signature.toJson()) !== JSON.stringify(b.signature.toJson())) issues.push("SignatureData JSON differs between versions");
  for (const name of ["IDENTITY_ATTESTOR", "IDENTITY_ATTESTATION_RECIPIENT", "ATTESTATION_ID", "ATTESTATION_NAME", "ATTESTATION_TYPE"] as const) {
    if ((OLD as any)[name]?.vdxfid !== (NEW as any)[name]?.vdxfid) issues.push(`${name} key differs or is missing in the old library`);
  }
  return issues;
}

async function main() {
  console.log(`wallet libraries: verus-typescript-primitives ${lockPin("verus-typescript-primitives")}, verusid-ts-client ${lockPin("verusid-ts-client")}`);
  const oldClient = await verusIdClient(walletRequire("verusid-ts-client"));
  const manifests = listManifests();
  let flagged = 0;
  for (const m of manifests) {
    const issues = await compare(m, oldClient).catch((e: Error) => [`check stopped: ${e.message}`]);
    const diffs = issues.filter((i) => !i.startsWith("NOTE") && !i.startsWith("WALLET "));
    if (diffs.length) flagged++;
    console.log(`${diffs.length ? "DIFF" : "same"} ${m.id}`);
    for (const i of issues) console.log(`      ${i}`);
  }
  console.log(`${manifests.length} outputs compared, ${flagged} not as expected (DIFF = read differently by the wallet's library versions, or the wallet validators gave an unexpected verdict, or a check threw; NOTE = same in both versions; WALLET = the wallet validators' verdict, as expected)`);
  if (flagged || manifests.length === 0) process.exitCode = 1;
}
main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
