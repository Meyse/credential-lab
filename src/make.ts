import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import QRCode from "qrcode";
import { OUT_DIR, PUBLIC_ORIGIN } from "./config.js";
import { encodePacket, sha256, signAttestation } from "./attestation.js";
import { askKeys, getAsk, walletAccepts } from "./asks.js";
import { credentialOfferDetails, parseResponseMode, responseURIsFor, sha256hex, signRequest, userDataDetails, type ResponseMode, type UserDataAsk } from "./request.js";
import { assertTestnet, getIdentity, rpc } from "./rpc.js";
import { getTemplate, STRESS_FIELDS, type Field } from "./templates.js";
import { DEFAULT_VISUALS } from "./visuals.js";

export const BAD_CASES = ["none", "expired", "wrong-recipient", "broken-signature", "wrong-hash", "long-names", "many-fields", "no-photo"] as const;
export type BadCase = (typeof BAD_CASES)[number];

/** What `check` must report for each case. Stress cases are valid data and must pass. */
export const EXPECTED: Record<BadCase, { pass: boolean; reason?: string }> = {
  "none": { pass: true },
  "expired": { pass: false, reason: "expired" },
  "wrong-recipient": { pass: false, reason: "recipient-mismatch" },
  "broken-signature": { pass: false, reason: "credential-signature-invalid" },
  "wrong-hash": { pass: false, reason: "data-hash-mismatch" },
  "long-names": { pass: true },
  "many-fields": { pass: true },
  "no-photo": { pass: true },
};

/** Accepts only a known bad-case name (the name is part of the output path). */
export function parseBadCase(value: unknown): BadCase {
  if (typeof value === "string" && (BAD_CASES as readonly string[]).includes(value)) return value as BadCase;
  throw new Error(`Unknown bad case "${String(value)}". Known bad cases: ${BAD_CASES.join(", ")}`);
}

/** Two disposable identities (alice@, test3@). The wrong-recipient case names the first one that is not the intended recipient. */
const OTHER_RECIPIENTS = ["i5f5njYtso65186mo5WHMkRme9YG6hrZE2", "iCX6T7r8VMMfr94aEKHSWKmKRnjtin9XH9"];
export const wrongRecipientFor = (recipient: string) => OTHER_RECIPIENTS.find((r) => r !== recipient)!;

/** The response encryption address of a data request: the first Sapling address of the daemon wallet. */
export function pickEncryptAddress(addresses: string[]): string {
  const sapling = addresses.find((a) => a.startsWith("zs1"));
  if (!sapling) throw new Error("The daemon wallet has no Sapling address. A data request must name encryptResponseToAddress (today's wallet refuses one without it). Pass encryptTo, or add a Sapling address to the VRSCTEST wallet yourself; this tool does not change the wallet.");
  return sapling;
}

/** A response encryption address must be a Sapling address (`zs1…`), also when the caller passes one. */
export function assertSaplingAddress(address: string): string {
  if (!/^zs1[0-9a-z]+$/.test(address)) throw new Error("encryptTo must be a Sapling address (zs1…).");
  return address;
}

export type OfferInput = {
  template: string; issuer?: string; recipient: string; values?: Record<string, string>;
  issueDate?: string; expiryDate?: string; badCase?: BadCase;
};
export type Manifest = {
  id: string; type: "offer" | "ask"; template: string; badCase: BadCase; expected: { pass: boolean; reason?: string };
  issuer: string; recipient?: string; dataUrl?: string; dataHash?: string; deeplink: string; createdAt: number;
  leafCount?: number; packetBytes?: number; deeplinkChars: number;
  /** Set when the manifest is read: the directory it was read from. `check` requires it to equal `id`. */
  dir?: string;
  /** Requests only: request type, data type, and whether today's wallet validator accepts the variant. */
  requestType?: UserDataAsk["requestType"]; dataType?: UserDataAsk["dataType"]; walletAccepts?: boolean;
  /** Requests only: where the wallet sends its response, the address, and what binds a response to this request. */
  response?: ResponseMode; responseUrl?: string; requestID?: string; requestHash?: string; userDataRequestID?: string; encryptTo?: string;
};

const day = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

async function resolveId(nameOrAddress: string): Promise<{ address: string; fqn: string }> {
  const r = await getIdentity(nameOrAddress);
  return { address: r.identity.identityaddress, fqn: r.fullyqualifiedname ?? `${r.identity.name}.VRSCTEST@` };
}

async function writeOutput(m: Omit<Manifest, "deeplinkChars">, packetHex?: string): Promise<Manifest & { qrFile: string }> {
  const dir = path.join(OUT_DIR, m.id);
  fs.mkdirSync(dir, { recursive: true });
  const manifest: Manifest = { ...m, deeplinkChars: m.deeplink.length };
  if (packetHex) fs.writeFileSync(path.join(dir, "data.hex"), packetHex);
  fs.writeFileSync(path.join(dir, "deeplink.txt"), m.deeplink);
  const qrFile = path.join(dir, "qr.png");
  // Large modules and a full quiet zone, so a phone camera reads it from the Mac screen at arm's length.
  await QRCode.toFile(qrFile, m.deeplink, { errorCorrectionLevel: "L", margin: 4, scale: 8 });
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  return { ...manifest, qrFile };
}

/** Makes a signed credential or pass, hosts its data, and makes the signed GenericRequest offering it. */
export async function makeOffer(input: OfferInput) {
  const template = getTemplate(input.template);
  const badCase = parseBadCase(input.badCase ?? "none");
  await assertTestnet();
  const issuer = await resolveId(input.issuer || template.defaultIssuer.address);
  const recipient = await resolveId(input.recipient);
  const now = Date.now();
  let issueDate = input.issueDate || iso(now);
  let expiryDate = input.expiryDate || iso(now + template.validYears * 365 * day);
  let fields: Field[] = template.fields.map((f) => ({ ...f, value: input.values?.[f.ref] ?? f.value }));
  const visuals = { ...DEFAULT_VISUALS[template.id] };
  if (badCase === "expired") { issueDate = iso(now - 2 * 365 * day); expiryDate = iso(now - day); }
  if (badCase === "long-names") fields = fields.map((f) => f.ref === "IDENTITY_FIRSTNAME" ? { ...f, value: "Alexandra-Maximiliana ".repeat(6).trim() } : f.ref === "IDENTITY_LASTNAME" ? { ...f, value: "Van-Der-Longname-Testington ".repeat(6).trim() } : f);
  if (badCase === "many-fields") fields = [...fields, ...STRESS_FIELDS.filter((s) => !fields.some((f) => f.ref === s.ref))];
  if (badCase === "no-photo") visuals.photo = false;
  const recipientLeaf = badCase === "wrong-recipient" ? wrongRecipientFor(recipient.address) : recipient.address;

  const signed = await signAttestation({ template, fields, issuer, recipientLeaf, issueDate, expiryDate, visuals });
  let packet = signed.packet;
  if (badCase === "broken-signature") {
    const sig = Buffer.from(signed.signatureJson.signature, "base64");
    sig[sig.length - 5] ^= 0xff; // flip a byte inside the compact signature, not the header
    packet = encodePacket(signed.mmrJson, { ...signed.signatureJson, signature: sig.toString("base64") }, template.title);
  }
  let dataHash = sha256(packet);
  if (badCase === "wrong-hash") { dataHash = Buffer.from(dataHash); dataHash[0] ^= 0xff; }

  const id = `${template.id}-${badCase}-${randomBytes(4).toString("hex")}`;
  const dataUrl = `${PUBLIC_ORIGIN}/data/${id}`;
  const request = await signRequest(credentialOfferDetails(recipient.address, dataUrl, dataHash), issuer.address);
  return writeOutput({
    id, type: "offer", template: template.id, badCase, expected: EXPECTED[badCase], issuer: issuer.address, recipient: recipient.address,
    dataUrl, dataHash: dataHash.toString("hex"), deeplink: request.toWalletDeeplinkUri(), createdAt: Math.floor(now / 1000),
    leafCount: signed.leaves.length, packetBytes: packet.length,
  }, packet.toString("hex"));
}

export type AskInput = { template: string; signer?: string; dataType?: UserDataAsk["dataType"]; requestType?: UserDataAsk["requestType"]; encryptTo?: string; response?: ResponseMode };

/** Makes a signed UserDataRequest (the verifier asks the wallet to share data). */
export async function makeAsk(input: AskInput) {
  const t = getAsk(input.template);
  const requestType = input.requestType ?? t.ask.requestType;
  const dataType = input.dataType ?? t.ask.dataType;
  if (!["CREDENTIAL", "ATTESTATION"].includes(requestType)) throw new Error(`Unknown request type ${requestType}. Use CREDENTIAL or ATTESTATION.`);
  if (!["FULL_DATA", "PARTIAL_DATA"].includes(dataType)) throw new Error(`Unknown data type ${dataType}. Use FULL_DATA or PARTIAL_DATA.`);
  await assertTestnet();
  const signer = await resolveId(input.signer || t.defaultSigner);
  const keys = askKeys(t.id, dataType);
  const ask: UserDataAsk = { requestType, dataType, keys: keys.search, searchText: keys.searchText, ...(keys.requested.length ? { requestedKeys: keys.requested } : {}) };
  const encryptTo = input.encryptTo ? assertSaplingAddress(input.encryptTo) : pickEncryptAddress(await rpc<string[]>("z_listaddresses"));
  const response = parseResponseMode(input.response);
  const id = `${t.id}-${requestType.toLowerCase()}-${dataType.toLowerCase().replace("_data", "")}-${randomBytes(4).toString("hex")}`;
  const responseUrl = `${PUBLIC_ORIGIN}/response/${id}`;
  const request = await signRequest(userDataDetails(ask), signer.address, { encryptTo, responseURIs: responseURIsFor(response, responseUrl) });
  const detail = request.details[0] as any;
  return writeOutput({
    id, type: "ask", template: t.id, badCase: "none", expected: { pass: true }, issuer: signer.address, deeplink: request.toWalletDeeplinkUri(),
    createdAt: Math.floor(Date.now() / 1000), requestType, dataType, walletAccepts: walletAccepts({ requestType, dataType }),
    response, ...(response === "none" ? {} : { responseUrl }), requestID: request.requestID!.toIAddress(), requestHash: request.getRawDataSha256().toString("hex"),
    userDataRequestID: detail.data.requestID?.toIAddress(), encryptTo,
  });
}

export function readManifest(id: string): Manifest {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error("bad id");
  return { ...JSON.parse(fs.readFileSync(path.join(OUT_DIR, id, "manifest.json"), "utf8")), dir: id };
}
export function readHostedHex(id: string): string | null {
  if (!/^[a-z0-9-]+$/.test(id)) return null;
  const file = path.join(OUT_DIR, id, "data.hex");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
}
export function listManifests(): Manifest[] {
  if (!fs.existsSync(OUT_DIR)) return [];
  return fs.readdirSync(OUT_DIR).filter((d) => fs.existsSync(path.join(OUT_DIR, d, "manifest.json"))).map(readManifest).sort((a, b) => a.createdAt - b.createdAt);
}
export { sha256hex };
