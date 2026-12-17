import { createHash, randomBytes } from "node:crypto";
import {
  AuthenticationRequestDetails, AuthenticationRequestOrdinalVDXFObject, BigNumber, CompactIAddressObject, CrossChainDataRef,
  CrossChainDataRefKey, DataDescriptor, DataPacketRequestDetails, DataPacketRequestOrdinalVDXFObject, GenericRequest,
  RecipientConstraint, ResponseURI, SaplingPaymentAddress, URLRef, UserDataRequestDetails, UserDataRequestOrdinalVDXFObject,
  VdxfUniValue, VerifiableSignatureData,
} from "verus-typescript-primitives";
import { VRSCTEST_SYSTEM_ID } from "./config.js";
import { rpc } from "./rpc.js";

const compact = (address: string) => CompactIAddressObject.fromAddress(address, "VRSCTEST");
/** Request IDs as i-addresses derived from a random name (deeplink-sim pattern; keeps names short for Hermes). */
export const newRequestId = (prefix: string) =>
  CompactIAddressObject.fromAddress(CompactIAddressObject.fromFQN(`${prefix}-${randomBytes(16).toString("hex")}`, "VRSCTEST").toIAddress());

/** The signable object Valu's "Create Attestation" tab makes: DataDescriptor{ VdxfUniValue{ CrossChainDataRef(URLRef url+hash) } }. */
export function urlDescriptor(url: string, dataHash: Buffer): DataDescriptor {
  const ref = new URLRef({ version: URLRef.LAST_VERSION, flags: URLRef.FLAG_HAS_HASH, url, dataHash } as any);
  const uni = new VdxfUniValue({ values: [{ [CrossChainDataRefKey.vdxfid]: new CrossChainDataRef(ref) }] as any });
  return DataDescriptor.fromJson({ version: 1, objectdata: uni.toBuffer().toString("hex") } as any);
}

/** Auth detail first with a REQUIRED_ID recipient constraint, then the Data Packet (Valu generator order). */
export function credentialOfferDetails(recipient: string, url: string, dataHash: Buffer): GenericRequest["details"] {
  const auth = new AuthenticationRequestOrdinalVDXFObject({ data: new AuthenticationRequestDetails({
    recipientConstraints: [new RecipientConstraint({ type: RecipientConstraint.REQUIRED_ID, identity: compact(recipient) })],
  }) });
  const flags = DataPacketRequestDetails.FLAG_FOR_TRANSMITTAL_TO_USER.or(DataPacketRequestDetails.FLAG_HAS_URL_FOR_DOWNLOAD);
  const packet = new DataPacketRequestOrdinalVDXFObject({ data: new DataPacketRequestDetails({
    flags, requestID: newRequestId("credential-lab-packet"), signableObjects: [urlDescriptor(url, dataHash)],
  }) });
  return [auth, packet];
}

/** `keys`: search keys; `searchText`: the UTF-8 text a search key's leaf must hold (a key without text matches any value). */
export type UserDataAsk = { requestType: "ATTESTATION" | "CREDENTIAL"; dataType: "FULL_DATA" | "PARTIAL_DATA"; keys: string[]; searchText?: Record<string, string>; requestedKeys?: string[]; signer?: string };

export function userDataDetails(ask: UserDataAsk): GenericRequest["details"] {
  return [new UserDataRequestOrdinalVDXFObject({ data: new UserDataRequestDetails({
    flags: new BigNumber(0),
    requestType: UserDataRequestDetails[ask.requestType],
    dataType: UserDataRequestDetails[ask.dataType],
    requestID: newRequestId("credential-lab-ask"),
    searchDataKey: ask.keys.map((k) => ({ [k]: Buffer.from(ask.searchText?.[k] ?? "", "utf8") })),
    ...(ask.requestedKeys?.length ? { requestedKeys: ask.requestedKeys } : {}),
    ...(ask.signer ? { signer: compact(ask.signer) } : {}),
  }) })];
}

/** Builds and signs a testnet GenericRequest with the daemon (signdata over the raw request hash, as deeplink-sim does). */
/** Where the wallet sends its signed response: POST of the response bytes, a redirect with the response in the URL, or nowhere. */
export const RESPONSE_MODES = ["post", "redirect", "none"] as const;
export type ResponseMode = (typeof RESPONSE_MODES)[number];

export function parseResponseMode(value: unknown): ResponseMode {
  if (value === undefined || value === "") return "post";
  if (typeof value === "string" && (RESPONSE_MODES as readonly string[]).includes(value)) return value as ResponseMode;
  throw new Error(`Unknown response mode "${String(value)}". Use post, redirect or none.`);
}

/** The request's response URI list: one URI of the chosen type, or none. */
export function responseURIsFor(mode: ResponseMode, url: string): ResponseURI[] {
  if (mode === "none") return [];
  return [ResponseURI.fromUriString(url, mode === "post" ? ResponseURI.TYPE_POST : ResponseURI.TYPE_REDIRECT)];
}

export async function signRequest(details: GenericRequest["details"], signer: string, opts: { encryptTo?: string; createdAt?: number; responseURIs?: ResponseURI[] } = {}): Promise<GenericRequest> {
  const request = new GenericRequest({
    flags: GenericRequest.FLAG_IS_TESTNET, requestID: newRequestId("credential-lab"),
    createdAt: new BigNumber(opts.createdAt ?? Math.floor(Date.now() / 1000)), details, responseURIs: opts.responseURIs?.length ? opts.responseURIs : [],
    encryptResponseToAddress: opts.encryptTo ? SaplingPaymentAddress.fromAddressString(opts.encryptTo) : undefined,
    signature: new VerifiableSignatureData({ isTestnet: true, systemID: compact(VRSCTEST_SYSTEM_ID), identityID: compact(signer) }),
  } as any);
  request.setFlags(); request.setSigned();
  const signed = await rpc<{ signature: string }>("signdata", [{ address: signer, datahash: request.getRawDataSha256().toString("hex"), hashtype: "sha256" }]);
  request.signature!.signatureAsVch = Buffer.from(signed.signature, "base64");
  return request;
}

export const sha256hex = (b: Buffer) => createHash("sha256").update(b).digest("hex");
