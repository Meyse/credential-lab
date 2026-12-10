import { createHash, randomBytes } from "node:crypto";
import {
  DataDescriptor, MMRDescriptor, MMRDescriptorKey, SignatureData, SignatureDataKey, VdxfUniValue,
} from "verus-typescript-primitives";
import { DERIVED_KEYS, keyId, type KeyRef } from "./keys.js";
import { attestationType } from "./pass-format.js";
import { rpc } from "./rpc.js";
import type { Field, Template } from "./templates.js";
import { placeholderPhotoPng, type Visuals } from "./visuals.js";

export type Leaf = { key: string; label: string; mimetype: string; message?: string; base64?: string };

export type AttestationInput = {
  template: Template;
  fields: Field[];
  issuer: { address: string; fqn: string };
  /** Recipient i-address written into the IDENTITY_ATTESTATION_RECIPIENT leaf. */
  recipientLeaf: string;
  issueDate: string;
  expiryDate: string;
  visuals: Visuals;
};

export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest();

/** Leaves in signing order. The five labels the wallet requires come first. */
export function buildLeaves(input: AttestationInput, attestationId: string): Leaf[] {
  const t = input.template;
  const text = (ref: KeyRef, label: string, message: string): Leaf => ({ key: keyId(ref), label, mimetype: "text/plain", message });
  const leaves: Leaf[] = [
    text("ATTESTATION_NAME", "Attestation name", t.title),
    text("ATTESTATION_TYPE", "Attestation type", attestationType(t.kind, t.id)),
    text("ATTESTATION_ID", "Attestation ID", attestationId),
    text("IDENTITY_ATTESTOR", "Attestor", input.issuer.fqn),
    text("IDENTITY_ATTESTATION_RECIPIENT", "Recipient", input.recipientLeaf),
    text("credential.issuername", "Issuer name", t.issuerName),
    text("credential.templateid", "Template", t.id),
    text("credential.issuedate", "Issue date", input.issueDate),
    text("credential.expirydate", "Expiry date", input.expiryDate),
    ...input.fields.filter((f) => f.value !== "").map((f) => text(f.ref, f.label, f.value)),
    text("visual.cardcolour", "Card colour", input.visuals.colour),
    text("visual.issuerlogo", "Issuer logo", input.visuals.logo),
  ];
  if (input.visuals.photo && t.photoKey) {
    leaves.push({ key: keyId(t.photoKey), label: "Photo", mimetype: "image/png", base64: placeholderPhotoPng().toString("base64") });
  }
  return leaves;
}

export type SignedAttestation = {
  attestationId: string;
  leaves: Leaf[];
  mmrJson: any;
  signatureJson: any;
  /** The hosted bytes: one DataDescriptor (no mimetype) holding a VdxfUniValue [MMRDescriptor, SignatureData]. */
  packet: Buffer;
};

/** Signs the leaves as an MMR with the issuer identity through daemon `signdata` (free; no transaction). */
export async function signAttestation(input: AttestationInput): Promise<SignedAttestation> {
  const attestationId = randomBytes(16).toString("hex");
  const leaves = buildLeaves(input, attestationId);
  const mmrdata = leaves.map((l) => l.base64 !== undefined
    ? { flags: 0, label: l.key, mimetype: l.mimetype, serializedbase64: l.base64 }
    : { flags: 0, label: l.key, mimetype: l.mimetype, message: l.message });
  const result = await rpc<any>("signdata", [{ address: input.issuer.address, createmmr: true, mmrdata }], 120_000);
  if (!result?.mmrdescriptor || !result?.signaturedata) throw new Error("signdata returned no MMR descriptor or signature data");
  return { attestationId, leaves, mmrJson: result.mmrdescriptor, signatureJson: result.signaturedata, packet: encodePacket(result.mmrdescriptor, result.signaturedata, input.template.title) };
}

export function encodePacket(mmrJson: any, signatureJson: any, label: string): Buffer {
  const uni = new VdxfUniValue({ values: [
    { [MMRDescriptorKey.vdxfid]: MMRDescriptor.fromJson(mmrJson) },
    { [SignatureDataKey.vdxfid]: SignatureData.fromJson(signatureJson) },
  ] as any });
  return DataDescriptor.fromJson({ version: 1, label, objectdata: uni.toBuffer().toString("hex") } as any).toBuffer();
}

export type DecodedPacket = { descriptor: DataDescriptor; mmr: MMRDescriptor; signature: SignatureData; leaves: Array<{ key: string; mimetype: string; message?: string; bytes?: number; salt: string }> };

/** Parses hosted bytes the way the wallet does (DataDescriptor -> VdxfUniValue -> MMR + signature). */
export function decodePacket(bytes: Buffer, lib: any = { DataDescriptor, VdxfUniValue, MMRDescriptorKey, SignatureDataKey }): DecodedPacket {
  const descriptor = new lib.DataDescriptor();
  descriptor.fromBuffer(bytes);
  if (descriptor.mimeType) throw new Error("hosted descriptor has a mimetype; the wallet treats it as content, not an attestation");
  const uni = new lib.VdxfUniValue();
  uni.fromBuffer(Buffer.from(descriptor.objectdata));
  let mmr: any; let signature: any;
  for (const v of uni.values) {
    if (v[lib.MMRDescriptorKey.vdxfid]) mmr = v[lib.MMRDescriptorKey.vdxfid];
    if (v[lib.SignatureDataKey.vdxfid]) signature = v[lib.SignatureDataKey.vdxfid];
  }
  if (!mmr || !signature) throw new Error("hosted packet has no MMR descriptor and signature pair");
  const leaves = (mmr.dataDescriptors as any[]).map((d) => {
    const j = d.toJson();
    const message = j?.objectdata?.message;
    return { key: j.label, mimetype: j.mimetype, message, bytes: message === undefined ? Buffer.from(d.objectdata).length : undefined, salt: Buffer.from(d.salt ?? []).toString("hex") };
  });
  return { descriptor, mmr, signature, leaves };
}

export const RECIPIENT_KEY = () => keyId("IDENTITY_ATTESTATION_RECIPIENT");
export const EXPIRY_KEY = DERIVED_KEYS["credential.expirydate"];
