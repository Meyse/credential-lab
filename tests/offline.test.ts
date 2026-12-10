import { describe, expect, it } from "vitest";
import { GenericRequest, DataPacketRequestOrdinalVDXFObject, AuthenticationRequestOrdinalVDXFObject } from "verus-typescript-primitives";
import { buildLeaves, decodePacket, encodePacket, sha256 } from "../src/attestation.js";
import { keyId } from "../src/keys.js";
import { credentialOfferDetails } from "../src/request.js";
import { getTemplate, TEMPLATES } from "../src/templates.js";
import { DEFAULT_VISUALS } from "../src/visuals.js";

// Captured daemon signdata output for a two-leaf MMR (VRSCTEST, verification@). No daemon needed.
const MMR = {
  version: 1, objecthashtype: 5, mmrhashtype: 1,
  mmrroot: { version: 1, flags: 0, objectdata: "933bda116b9e2a60e4b77c190e5ec8e303ea092af32952d1d075f3e0961f3766" },
  mmrhashes: { version: 1, flags: 0, objectdata: "41d826d3c6cbbc3a96992670d2f604e959fd1a8c01410244e69ec51e8f6509c3b2a4fb41a78a4d4b5057bcd0ae1219310d9571c6486d3ac79e520c49ff9e2309c7d45bc800dfb10a90181e3bcf5afefaf29dbb54504835" },
  datadescriptors: [
    { version: 1, flags: 98, mimetype: "text/plain", objectdata: { message: "Alice" }, label: "iLB8SG7ErJtTYcG1f4w9RLuMJPpAsjFkiL", salt: "75cce84823d3e57becd5484644ad4ce0b4fccdcf280173653c48487be2d134ee" },
    { version: 1, flags: 98, mimetype: "text/plain", objectdata: { message: "Test" }, label: "iKRmfy4xgjWQyPdXYie6dJezRXF4aKdbHB", salt: "bd78b697290cac3d039683397b9f2228948434f1f2682c389837694bb265578f" },
  ],
};
const SIG = { version: 1, systemid: "iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq", hashtype: 1, signaturehash: "66371f96e0f375d0d15229f32a09ea03e3c85e0e197cb7e4602a9e6b11da3b93", identityid: "iLDXrgGXHxQRaQ9x7AAWKortf7T98YZ1Tn", signaturetype: 1, signature: "AgWArBQAAUEfeQVEy8r9ELwscg0gmZxg0GhudwFO8vnwMlSCE7BFcfsUpUsIfg9z0kyBy42c3k8/XZmVjqIt/+ZCxy0ucaH0kg==" };

describe("hosted attestation packet", () => {
  it("round-trips the daemon's MMR and signature through the wallet's parse path", () => {
    const d = decodePacket(encodePacket(MMR, SIG, "UK driving licence (test)"));
    expect(d.leaves.map((l) => [l.key, l.message])).toEqual([["iLB8SG7ErJtTYcG1f4w9RLuMJPpAsjFkiL", "Alice"], ["iKRmfy4xgjWQyPdXYie6dJezRXF4aKdbHB", "Test"]]);
    expect(d.signature.identityID).toBe("iLDXrgGXHxQRaQ9x7AAWKortf7T98YZ1Tn");
    expect(d.descriptor.mimeType ?? "").toBe(""); // the wallet treats a descriptor with a mimetype as content, not an attestation
  });
});

describe("offer request", () => {
  it("puts the recipient constraint first and carries the URL and the exact data hash", () => {
    const hash = sha256(Buffer.from("packet"));
    const details = credentialOfferDetails("iQjVunnXvHswZhmNnqT4ucbRmvDkr5hBAg", "http://127.0.0.1:8790/data/x", hash);
    const req = new GenericRequest({ details } as any);
    const back = new GenericRequest(); back.fromBuffer(req.toBuffer());
    expect(back.details[0]).toBeInstanceOf(AuthenticationRequestOrdinalVDXFObject);
    expect((back.details[0] as any).data.recipientConstraints[0].identity.toIAddress()).toBe("iQjVunnXvHswZhmNnqT4ucbRmvDkr5hBAg");
    const packet = back.details[1] as DataPacketRequestOrdinalVDXFObject;
    expect(packet.data.flags.toNumber() & (16 | 32)).toBe(16 | 32); // transmittal to user + URL for download
  });
});

describe("templates", () => {
  it("every template yields the five labels the wallet requires, and no duplicate keys", () => {
    const required = ["ATTESTATION_NAME", "ATTESTATION_TYPE", "ATTESTATION_ID", "IDENTITY_ATTESTOR", "IDENTITY_ATTESTATION_RECIPIENT"].map((k) => keyId(k as any));
    for (const t of TEMPLATES) {
      const leaves = buildLeaves({ template: t, fields: t.fields, issuer: { address: t.defaultIssuer.address, fqn: t.defaultIssuer.name }, recipientLeaf: "x", issueDate: "2026-01-01", expiryDate: "2027-01-01", visuals: DEFAULT_VISUALS[t.id] }, "id");
      const keys = leaves.map((l) => l.key);
      expect(required.every((k) => keys.includes(k)), t.id).toBe(true);
      expect(new Set(keys).size, t.id).toBe(keys.length);
      expect(t.issuerName).toMatch(/TEST/);
    }
  });
  it("a pass is marked by its attestation type", () => {
    const t = getTemplate("humanpass");
    const leaves = buildLeaves({ template: t, fields: t.fields, issuer: { address: "a", fqn: "a@" }, recipientLeaf: "x", issueDate: "", expiryDate: "", visuals: DEFAULT_VISUALS.humanpass }, "id");
    expect(leaves.find((l) => l.key === keyId("ATTESTATION_TYPE"))?.message).toBe("pass/humanpass");
  });
});
