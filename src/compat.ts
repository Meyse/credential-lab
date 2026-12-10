/**
 * Compatibility check: reads every generated output with the library versions the wallet has
 * installed (~/dev/valu-wallet/node_modules) and reports anything the older version cannot read
 * or reads differently. Read-only towards the wallet checkout.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import * as NEW from "verus-typescript-primitives";
import { decodePacket } from "./attestation.js";
import { readRpcSettings, VRSCTEST_SYSTEM_ID } from "./config.js";
import { listManifests, readHostedHex, type Manifest } from "./make.js";
import { verusId } from "./verus.js";

const WALLET = process.env.WALLET_DIR || path.join(os.homedir(), "dev", "valu-wallet");
const walletRequire = createRequire(path.join(WALLET, "package.json"));
const OLD: typeof NEW = walletRequire("verus-typescript-primitives");

function lockPin(name: string): string {
  const lock = fs.readFileSync(path.join(WALLET, "pnpm-lock.yaml"), "utf8");
  return new RegExp(`${name}@https://codeload.github.com/VerusCoin/${name}/tar.gz/([0-9a-f]{7})`).exec(lock)?.[1] ?? "unknown";
}

function oldVerusId(): any {
  const { VerusIdInterface } = walletRequire("verusid-ts-client");
  const s = readRpcSettings();
  return new VerusIdInterface(VRSCTEST_SYSTEM_ID, s.url, { auth: { username: s.user, password: s.password } });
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

  if (m.type === "ask") {
    const d = old.details[0];
    if (!(d instanceof OLD.UserDataRequestOrdinalVDXFObject)) issues.push("old library does not read the detail as a UserDataRequest");
    else {
      if (!d.data.requestType.eq(OLD.UserDataRequestDetails.CREDENTIAL)) issues.push(`WALLET validator today accepts only requestType CREDENTIAL; this request uses ${d.data.requestType.toString()} (ATTESTATION)`);
      if (!d.data.dataType.eq(OLD.UserDataRequestDetails.FULL_DATA)) issues.push("WALLET validator today accepts only dataType FULL_DATA; this request is PARTIAL_DATA");
    }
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
  void verusId; // the new client is exercised by \`pnpm check\`
  const oldClient = oldVerusId();
  const manifests = listManifests();
  let flagged = 0;
  for (const m of manifests) {
    const issues = await compare(m, oldClient).catch((e: Error) => [`check stopped: ${e.message}`]);
    const diffs = issues.filter((i) => !i.startsWith("NOTE") && !i.startsWith("WALLET"));
    if (diffs.length) flagged++;
    console.log(`${diffs.length ? "DIFF" : "same"} ${m.id}`);
    for (const i of issues) console.log(`      ${i}`);
  }
  console.log(`${manifests.length} outputs compared, ${flagged} read differently by the wallet's library versions (NOTE = same in both versions, WALLET = today's wallet rules, not a library difference)`);
}
main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
