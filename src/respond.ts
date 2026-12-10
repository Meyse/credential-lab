/**
 * pnpm respond --id <request id> [--as <identity>] [--offer <offer id>] [--tamper signature|request]
 *
 * Plays the wallet without a phone: builds a share response to one of this tool's data requests with the
 * wallet's own code and library versions (WALLET_DIR must be a wallet checkout with src/redesign/credentials),
 * the same calls as shareResponse.js deliverShareResponse, and sends it to the request's response address.
 *
 * What differs from the phone:
 *  - Encryption: the wallet's encryptGenericResponseDetails.js and encryptDataDescriptor.js run unchanged; only
 *    the native call (react-native-verus Tools.encryptVerusData) is replaced by tools/response-encryptor, which
 *    calls verus_zfunc::encrypt_data from VerusCoin/librustzcash.
 *  - Signing: the daemon signs the response hash (`signdata` over getRawDataSha256) instead of the wallet's
 *    offline key signing in verusid-ts-client. Both make a VerusID signature over the same hash.
 *  - Delivery: fetch instead of axios (POST) and instead of opening a browser (redirect).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { decodePacket } from "./attestation.js";
import { getAsk } from "./asks.js";
import { ROOT, VRSCTEST_SYSTEM_ID } from "./config.js";
import { listManifests, readHostedHex, readManifest } from "./make.js";
import { getIdentity, rpc, verusIdClient } from "./rpc.js";
import { DEFAULT_RECIPIENT } from "./templates.js";
import { loadWalletFile, stubWalletFile, WALLET, walletRequire } from "./wallet-code.js";

export const ENCRYPTOR = process.env.RESPONSE_ENCRYPTOR || path.join(ROOT, "tools", "response-encryptor", "target", "release", "response-encryptor");

/** Stand-in for react-native-verus Tools.encryptVerusData: same output fields ({encryptedData, ephemeralPublicKey} hex). */
function nativeEncrypt(address: string, dataHex: string) {
  if (!fs.existsSync(ENCRYPTOR)) throw new Error(`Encryption helper not built. Run: cargo build --release --manifest-path tools/response-encryptor/Cargo.toml`);
  const out = JSON.parse(execFileSync(ENCRYPTOR, { input: JSON.stringify({ encryptResponseToAddress: address, plaintextHex: dataHex }) }).toString());
  return { encryptedData: out.encryptedDataHex, ephemeralPublicKey: out.ephemeralPublicKeyHex };
}

async function main() {
  const { values: v } = parseArgs({ options: { id: { type: "string" }, as: { type: "string" }, offer: { type: "string" }, tamper: { type: "string" } } });
  if (!v.id) throw new Error("Usage: pnpm respond --id <request id> [--as <identity>] [--offer <offer id>] [--tamper signature|request]");
  if (v.tamper && !["signature", "request"].includes(v.tamper)) throw new Error("--tamper takes signature or request");
  const m = readManifest(v.id);
  if (m.type !== "ask") throw new Error(`${m.id} is not a data request`);

  const OLD = walletRequire("verus-typescript-primitives");
  if (!fs.existsSync(path.join(WALLET, "src/redesign/credentials/shareResponse.js"))) throw new Error(`WALLET_DIR (${WALLET}) has no src/redesign/credentials/shareResponse.js. Point WALLET_DIR at a wallet checkout with the credential redesign.`);
  stubWalletFile("src/utils/api/channels/dlight/requests/encrypt", { encryptData: async (address: string, hex: string) => nativeEncrypt(address, hex) });
  const share = loadWalletFile("src/redesign/credentials/shareResponse");
  const { encryptGenericResponseDetails } = loadWalletFile("src/utils/deeplink/genericResponse/encryptGenericResponseDetails");
  const { prepareGenericResponseForSigning } = loadWalletFile("src/utils/deeplink/genericResponse/prepareGenericResponseForSigning");
  const { serializeStoredAttestation } = loadWalletFile("src/utils/attestations/serializedAttestation");

  // The responder and the credential it holds (issued to it, as the wallet requires).
  const as = (await getIdentity(v.as ?? m.recipient ?? DEFAULT_RECIPIENT)).identity.identityaddress as string;
  const matches = getAsk(m.template).matches;
  const offer = v.offer ? readManifest(v.offer) : listManifests().filter((o) => o.type === "offer" && o.template === matches && o.badCase === "none" && o.recipient === as).pop();
  if (!offer) throw new Error(`No good ${matches} made for ${as}. Make one first: pnpm make --template ${matches} --recipient ${as}`);
  const hex = readHostedHex(offer.id);
  if (!hex) throw new Error(`hosted data of ${offer.id} missing`);
  const { mmr, signature } = decodePacket(Buffer.from(hex, "hex"), OLD);
  const storedHex = serializeStoredAttestation(mmr, signature).toString("hex");

  // shareResponse.js: buildShareResponse, then deliverShareResponse's steps.
  const request = OLD.GenericRequest.fromWalletDeeplinkUri(m.deeplink);
  const response = share.buildShareResponse({ request, storedHex, systemID: VRSCTEST_SYSTEM_ID, identityID: as });
  await encryptGenericResponseDetails({ request, response });
  prepareGenericResponseForSigning({ request, response, handledBy: OLD.VERUS_MOBILE_GENERIC_REQUEST_HANDLER_ID });
  if (v.tamper === "request") response.requestHash = Buffer.alloc(32, 7); // validly signed, but for another request
  response.setSigned();
  const signed = await rpc<{ signature: string }>("signdata", [{ address: as, datahash: response.getRawDataSha256().toString("hex"), hashtype: "sha256" }]);
  response.signature.signatureAsVch = Buffer.from(signed.signature, "base64");
  if (v.tamper === "signature") response.signature.signatureAsVch[response.signature.signatureAsVch.length - 5] ^= 0xff;
  const walletVerifies = await (await verusIdClient(walletRequire("verusid-ts-client"))).verifyGenericResponse(response).catch((e: Error) => `threw: ${e.message}`);
  const bytes: Buffer = response.toBuffer();
  console.log(`response for ${m.id}: ${bytes.length} bytes, signer ${as}, encrypted=${response.detailsAreEncrypted()}, credential ${offer.id}, wallet library verifies=${walletVerifies}${v.tamper ? `, tampered: ${v.tamper}` : ""}`);

  const uri = share.responseUriOf(request);
  if (!uri) { console.log("The request names no response address: the wallet signs and sends nothing."); return; }
  const base64url = walletRequire("base64url").default ?? walletRequire("base64url");
  let res: Response;
  if (uri.type.eq(OLD.ResponseURI.TYPE_POST)) {
    res = await fetch(uri.getUriString(), { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: new Uint8Array(bytes) });
    console.log(`POST ${uri.getUriString()} -> HTTP ${res.status} ${await res.text()}`);
  } else {
    const url = new URL(uri.getUriString());
    url.searchParams.set(OLD.GENERIC_RESPONSE_DEEPLINK_VDXF_KEY.vdxfid, base64url(bytes));
    res = await fetch(url);
    console.log(`GET (redirect, ${url.toString().length} characters) ${uri.getUriString()}?… -> HTTP ${res.status}`);
  }
}

main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
