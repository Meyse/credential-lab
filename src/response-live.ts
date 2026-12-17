/** The live daemon side of response checks (VRSCTEST only: every call goes through the chain guard in rpc.ts). */
import { DataDescriptor, type GenericResponse } from "verus-typescript-primitives";
import { checkAttestation, checkPartialAttestation } from "./check.js";
import { innerDetailsFromPlaintext, type ResponseDaemon } from "./response.js";
import { rpc, verusIdClient } from "./rpc.js";

/**
 * Daemon `decryptdata` uses the keys in the daemon wallet. For the wallet's encrypted details it returns the
 * inner DataDescriptor's object data as hex (it opens the nested descriptor itself); when it returns the whole
 * plaintext or a descriptor instead, the inner bytes are read from that.
 */
export function decryptResult(r: unknown): Buffer {
  if (typeof r === "string" && /^([0-9a-f]{2})+$/i.test(r)) return Buffer.from(r, "hex");
  const obj = r as any;
  if (obj && typeof obj.objectdata === "string") {
    const plain = Buffer.from(obj.objectdata, "hex");
    try { return innerDetailsFromPlaintext(plain); } catch { return plain; }
  }
  throw new Error(`decryptdata returned an unknown shape (${typeof r})`);
}

export const liveDaemon: ResponseDaemon = {
  async verifySignature(identity, hashHex, signature) {
    const r = await rpc<any>("verifysignature", [{ address: identity, datahash: hashHex, signature }]);
    return r?.signaturestatus === "verified";
  },
  async verifyEnvelope(response: GenericResponse) {
    return !!(await (await verusIdClient()).verifyGenericResponse(response));
  },
  async identityName(address) {
    const r = await rpc<any>("getidentity", [address]).catch(() => null);
    return r?.fullyqualifiedname ?? (r?.identity?.name ? `${r.identity.name}.VRSCTEST@` : null);
  },
  async decrypt(descriptor: DataDescriptor) {
    let r: unknown;
    try { r = await rpc("decryptdata", [{ datadescriptor: descriptor.toJson() }]); }
    catch (e) { throw new Error((e as Error).message.replace(/^daemon decryptdata: /, "the daemon says: ")); }
    return decryptResult(r);
  },
  async checkCredential(packet, requestedKeys) {
    const reasons: string[] = []; const notes: string[] = [];
    const decoded = requestedKeys ? await checkPartialAttestation(packet, requestedKeys, reasons, notes) : await checkAttestation(packet, reasons, notes);
    return { reasons, notes, issuer: decoded?.signature.identityID ?? null, leaves: decoded?.leaves ?? null };
  },
};
