import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  BigNumber, CompactIAddressObject, DataDescriptor, DataDescriptorOrdinalVDXFObject, DataResponseDetails, DataResponseOrdinalVDXFObject,
  EHashTypes, GenericRequest, GenericResponse, ResponseURI, UserDataRequestOrdinalVDXFObject, VerifiableSignatureData,
} from "verus-typescript-primitives";
import { askKeys } from "../src/asks.js";
import { responseUriProblems } from "../src/check.js";
import { OUT_DIR, VRSCTEST_SYSTEM_ID } from "../src/config.js";
import type { Manifest } from "../src/make.js";
import { parseDetailsBuffer, verifyResponse, type ResponseDaemon } from "../src/response.js";
import { receiveResponse, readStoredResponse } from "../src/response-store.js";
import { newRequestId, responseURIsFor, userDataDetails } from "../src/request.js";
import { RECIPIENT_KEY } from "../src/attestation.js";

const SIGNER = "iQjVunnXvHswZhmNnqT4ucbRmvDkr5hBAg"; // TestAlice
const ISSUER = "iLDXrgGXHxQRaQ9x7AAWKortf7T98YZ1Tn"; // verification@
const GOOD_SIG = Buffer.alloc(72, 1);
const compact = (a: string) => CompactIAddressObject.fromAddress(a, "VRSCTEST");

/** A share request as make.ts writes it (unsigned here: the request signature is not what these tests prove). */
function shareRequest(id: string, opts: { encryptTo?: boolean } = {}) {
  const keys = askKeys("prove-21", "FULL_DATA");
  const request = new GenericRequest({
    flags: GenericRequest.FLAG_IS_TESTNET, requestID: newRequestId("test"), createdAt: new BigNumber(1_800_000_000),
    details: userDataDetails({ requestType: "CREDENTIAL", dataType: "FULL_DATA", keys: keys.search }),
    responseURIs: responseURIsFor("post", `http://127.0.0.1:8790/response/${id}`),
  } as any);
  request.setFlags();
  const manifest: Manifest = {
    id, type: "ask", template: "prove-21", badCase: "none", expected: { pass: true }, issuer: ISSUER, deeplink: request.toWalletDeeplinkUri(),
    createdAt: 1, deeplinkChars: 0, requestType: "CREDENTIAL", dataType: "FULL_DATA", response: "post", responseUrl: `http://127.0.0.1:8790/response/${id}`,
    requestID: request.requestID!.toIAddress(), requestHash: request.getRawDataSha256().toString("hex"), ...(opts.encryptTo ? { encryptTo: "zs1test" } : {}),
  };
  return { request, manifest };
}

/** The response the wallet builds (shareResponse.js + prepareGenericResponseForSigning.js), details in the clear. */
function shareResponse(request: GenericRequest, signature = GOOD_SIG): GenericResponse {
  const detail = request.details[0] as UserDataRequestOrdinalVDXFObject;
  const r = new GenericResponse();
  r.setIsTestnet();
  r.details = [new DataResponseOrdinalVDXFObject({ data: new DataResponseDetails({ requestID: detail.data.requestID, data: new DataDescriptor({ objectdata: Buffer.from("credential") } as any) } as any) })];
  r.signature = new VerifiableSignatureData({ systemID: compact(VRSCTEST_SYSTEM_ID), identityID: compact(SIGNER) } as any);
  r.setSigned();
  r.requestID = request.requestID;
  r.requestHash = request.getRawDataSha256();
  r.requestHashType = new BigNumber(EHashTypes.HASH_SHA256);
  r.createdAt = new BigNumber(1_800_000_000);
  r.setFlags();
  r.signature!.signatureAsVch = signature;
  return r;
}

/** The daemon boundary: a signature verifies only when it is GOOD_SIG; the credential checks pass for a credential issued to SIGNER. */
const fakeDaemon = (over: Partial<ResponseDaemon> = {}): ResponseDaemon => ({
  verifySignature: async (_id, _hash, sig) => sig === GOOD_SIG.toString("base64"),
  verifyEnvelope: async (r) => r.signature!.signatureAsVch.equals(GOOD_SIG),
  identityName: async (a) => (a === SIGNER ? "TestAlice.VRSCTEST@" : "verification.VRSCTEST@"),
  decrypt: async () => { throw new Error("no key"); },
  checkCredential: async () => ({ reasons: [], notes: [], issuer: ISSUER, leaves: [
    { key: RECIPIENT_KEY(), mimetype: "text/plain", message: SIGNER, salt: "", keySigned: true },
    { key: askKeys("prove-21", "FULL_DATA").search[0], mimetype: "text/plain", message: "HumanPass", salt: "", keySigned: true },
  ] }),
  ...over,
});

const failed = (r: Awaited<ReturnType<typeof verifyResponse>>) => [...r.checks, ...r.credentials.flatMap((c) => c.checks)].filter((c) => c.pass !== true).map((c) => c.name);

describe("share response", () => {
  it("accepts a good response: signer, binding, credential, fields", async () => {
    const { request, manifest } = shareRequest("t-good");
    const r = await verifyResponse(shareResponse(request).toBuffer(), manifest, "post", fakeDaemon());
    expect(failed(r)).toEqual([]);
    expect(r.allPass).toBe(true);
    expect(r.signer).toEqual({ address: SIGNER, name: "TestAlice.VRSCTEST@" });
    expect(r.encryption).toBe("not-encrypted");
    expect(r.credentials[0].fields.find((f) => f.label === "Attestation name")?.value).toBe("HumanPass");
  });

  it("fails a response that answers another request", async () => {
    const { manifest } = shareRequest("t-wrong");
    const other = shareRequest("t-other").request;
    const r = await verifyResponse(shareResponse(other).toBuffer(), manifest, "post", fakeDaemon());
    expect(r.allPass).toBe(false);
    expect(failed(r)).toEqual(["Answers this request (request ID)", "Answers this request (request hash)", "Answers the data request (detail request ID)"]);
  });

  it("fails a response whose signature does not verify", async () => {
    const { request, manifest } = shareRequest("t-badsig");
    const r = await verifyResponse(shareResponse(request, Buffer.alloc(72, 2)).toBuffer(), manifest, "post", fakeDaemon());
    expect(failed(r)).toEqual(["Signature (daemon, identity at the signature height)", "Signature and time (verusid-ts-client)"]);
    expect(r.signer?.address).toBe(SIGNER);
  });

  it("reads encrypted details through the daemon, and says so when it cannot decrypt", async () => {
    const { request, manifest } = shareRequest("t-enc", { encryptTo: true });
    const plain = shareResponse(request);
    const detailsBuffer = plain.getDetailsBuffer();
    const enc = shareResponse(request);
    enc.details = [new DataDescriptorOrdinalVDXFObject({ data: new DataDescriptor({ flags: DataDescriptor.FLAG_ENCRYPTED_DATA, objectdata: Buffer.alloc(40, 9), epk: Buffer.alloc(32, 3) } as any) })];
    enc.flags = enc.flags.or(GenericResponse.FLAG_DETAILS_ARE_ENCRYPTED);
    const ok = await verifyResponse(enc.toBuffer(), manifest, "post", fakeDaemon({ decrypt: async () => detailsBuffer }));
    expect(ok.encryption).toBe("decrypted");
    expect(failed(ok)).toEqual([]);
    const no = await verifyResponse(enc.toBuffer(), manifest, "post", fakeDaemon());
    expect(no.encryption).toBe("cannot-decrypt");
    expect(no.checks.find((c) => c.name === "Details decrypted")).toMatchObject({ pass: null, detail: expect.stringContaining("cannot decrypt") });
    expect(no.allPass).toBe(false);
    expect(no.signer?.name).toBe("TestAlice.VRSCTEST@");
  });

  it("reads a multi-detail buffer (count first)", () => {
    const { request } = shareRequest("t-multi");
    const one = shareResponse(request).details[0];
    const buf = Buffer.concat([Buffer.from([2]), one.toBuffer(), one.toBuffer()]);
    expect(parseDetailsBuffer(buf, true)).toHaveLength(2);
    expect(() => parseDetailsBuffer(Buffer.concat([one.toBuffer(), Buffer.from([0])]), false)).toThrow(/bytes after/);
  });
});

describe("response store", () => {
  const ids: string[] = [];
  const saved = (id: string, manifest: Manifest) => { ids.push(id); fs.mkdirSync(path.join(OUT_DIR, id), { recursive: true }); fs.writeFileSync(path.join(OUT_DIR, id, "manifest.json"), JSON.stringify(manifest)); };
  afterAll(() => { for (const id of ids) fs.rmSync(path.join(OUT_DIR, id), { recursive: true, force: true }); });

  it("refuses a replay of the same request ID, an unknown ID, and unreadable bytes", async () => {
    const id = `test-replay-${randomBytes(4).toString("hex")}`;
    const { request, manifest } = shareRequest(id);
    saved(id, manifest);
    await expect(receiveResponse(id, Buffer.from("garbage"), "post", fakeDaemon())).rejects.toMatchObject({ status: 400 });
    expect(readStoredResponse(id)).toBeNull(); // unreadable bytes do not use up the request
    const first = await receiveResponse(id, shareResponse(request).toBuffer(), "post", fakeDaemon());
    expect(first.allPass).toBe(true);
    expect(readStoredResponse(id)?.signer?.address).toBe(SIGNER);
    await expect(receiveResponse(id, shareResponse(request).toBuffer(), "post", fakeDaemon())).rejects.toMatchObject({ status: 409 });
    await expect(receiveResponse("test-no-such-request", Buffer.from("x"), "post", fakeDaemon())).rejects.toMatchObject({ status: 404 });
  });

  it("refuses a response to a request made without a response address", async () => {
    const id = `test-none-${randomBytes(4).toString("hex")}`;
    const { request, manifest } = shareRequest(id);
    saved(id, { ...manifest, response: "none" });
    await expect(receiveResponse(id, shareResponse(request).toBuffer(), "post", fakeDaemon())).rejects.toMatchObject({ status: 404 });
  });
});

describe("response address in the request", () => {
  it("carries exactly one URI of the chosen type with the output's own address", () => {
    const { request, manifest } = shareRequest("t-uri");
    expect(responseUriProblems(request, manifest)).toEqual([]);
    expect(request.responseURIs![0].type.eq(ResponseURI.TYPE_POST)).toBe(true);
    expect(responseUriProblems(request, { ...manifest, response: "redirect" })).toEqual(["response-uri-type"]);
    expect(responseUriProblems(request, { ...manifest, responseUrl: "http://127.0.0.1:8790/response/other" })).toEqual(["response-uri-mismatch"]);
    expect(responseUriProblems(request, { ...manifest, response: "none" })).toEqual(["response-uri-unexpected"]);
    expect(responseUriProblems(request, { ...manifest, requestHash: "00" })).toEqual(["request-hash-mismatch"]);
  });
});
