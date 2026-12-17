import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import {
  DataDescriptor, DataDescriptorKey, MMRDescriptor, MMRDescriptorKey, SignatureData, SignatureDataKey, VdxfUniValue, VectorUint256Key,
} from "verus-typescript-primitives";
import { DERIVED_KEYS, keyId, type KeyRef } from "./keys.js";
import { attestationType, PASS_KIND_KEY } from "./pass-format.js";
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
    ...(t.kind === "pass" ? [text(PASS_KIND_KEY, "Pass kind", t.id)] : []),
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

/**
 * One `signdata` mmrdata entry per leaf, NESTED: the leaf's object data is a whole VDXF DataDescriptor
 * {label: <VDXF key>, mimetype, objectdata}. The daemon hashes each leaf as SHA256(objectdata + salt), so the
 * nested shape puts the key and mimetype inside the signed bytes. A flat entry ({label, message}) would keep the
 * key outside the hash: a shared leaf would then not prove which field its value belongs to.
 */
export function mmrEntry(l: Leaf) {
  const objectdata = l.base64 !== undefined ? Buffer.from(l.base64, "base64").toString("hex") : { message: l.message };
  return { vdxfdata: { [DataDescriptorKey.vdxfid]: { version: 1, flags: 0, label: l.key, mimetype: l.mimetype, objectdata } } };
}

/** Signs the leaves as an MMR with the issuer identity through daemon `signdata` (free; no transaction). */
export async function signAttestation(input: AttestationInput): Promise<SignedAttestation> {
  const attestationId = randomBytes(16).toString("hex");
  const leaves = buildLeaves(input, attestationId);
  const mmrdata = leaves.map(mmrEntry);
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

/** `data`: the leaf bytes as base64 when the leaf is not text (a photo). */
export type DecodedLeaf = { key: string; mimetype: string; message?: string; bytes?: number; data?: string; salt: string; keySigned: boolean };
export type DecodedPacket = { descriptor: DataDescriptor; mmr: MMRDescriptor; signature: SignatureData; leaves: DecodedLeaf[] };

/** Parses hosted bytes the way the wallet does (DataDescriptor -> VdxfUniValue -> MMR + signature). Reads nested and flat leaves. */
export function decodePacket(bytes: Buffer, lib: any = { DataDescriptor, DataDescriptorKey, VdxfUniValue, MMRDescriptorKey, SignatureDataKey }): DecodedPacket {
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
  const leaves = (mmr.dataDescriptors as any[]).map((d): DecodedLeaf => {
    const j = d.toJson();
    const nested = j?.objectdata?.[lib.DataDescriptorKey.vdxfid];
    const salt = Buffer.from(d.salt ?? []).toString("hex");
    if (nested) {
      const message = nested.objectdata?.message;
      const raw = message === undefined ? Buffer.from(typeof nested.objectdata === "string" ? nested.objectdata : "", "hex") : undefined;
      return { key: nested.label, mimetype: nested.mimetype, message, bytes: raw?.length, data: raw?.toString("base64"), salt, keySigned: true };
    }
    const message = j?.objectdata?.message;
    const raw = message === undefined ? Buffer.from(d.objectdata) : undefined;
    return { key: j.label, mimetype: j.mimetype, message, bytes: raw?.length, data: raw?.toString("base64"), salt, keySigned: false };
  });
  return { descriptor, mmr, signature, leaves };
}

export const RECIPIENT_KEY = () => keyId("IDENTITY_ATTESTATION_RECIPIENT");
export const EXPIRY_KEY = DERIVED_KEYS["credential.expirydate"];

const require = createRequire(import.meta.url);

/**
 * Checks the stored leaf-hash vector the way the wallet does (valu-wallet src/utils/attestations/validateMmr.js):
 * mmrhashes must be a VectorUint256 with one hash per leaf, each leaf hash must equal SHA256(objectdata + salt),
 * and the MMR built from those hashes must give the stored root. Returns the problems found.
 */
export function leafHashProblems(mmr: any, partial = false): string[] {
  const { primitives } = require("verusid-ts-client");
  const vec = new primitives.VDXFData();
  vec.fromBuffer(Buffer.from(mmr.mmrHashes.objectdata));
  if (vec.vdxfkey !== VectorUint256Key.vdxfid) return ["stored MMR hashes are not a VectorUint256"];
  const data = Buffer.from(vec.data);
  const count = data[0]; // compact size; under 253 leaves it is one byte
  if (count >= 253 || data.length !== 1 + 32 * count) return ["stored MMR hash vector has an unexpected size"];
  const hashes = Array.from({ length: count }, (_, i) => data.subarray(1 + 32 * i, 33 + 32 * i));
  const problems: string[] = [];
  const leafHash = (d: any) => createHash("sha256").update(Buffer.concat([Buffer.from(d.objectdata), Buffer.from(d.salt ?? [])])).digest();
  if (partial) {
    // A partial share holds only the shared leaves. Each one must be a different entry of the full hash vector.
    const used = new Set<number>();
    mmr.dataDescriptors.forEach((d: any, i: number) => {
      const h = leafHash(d);
      const at = hashes.findIndex((x, j) => !used.has(j) && x.equals(h));
      if (at < 0) problems.push(`shared leaf ${i} is not an entry of the stored MMR hash vector`); else used.add(at);
    });
  } else {
    if (hashes.length !== mmr.dataDescriptors.length) problems.push(`stored MMR has ${hashes.length} hashes for ${mmr.dataDescriptors.length} leaves`);
    mmr.dataDescriptors.forEach((d: any, i: number) => {
      if (!hashes[i] || !leafHash(d).equals(hashes[i])) problems.push(`leaf ${i} hash differs from the stored MMR hash`);
    });
  }
  const range = new primitives.MerkleMountainRange();
  for (const h of hashes) range.add(new primitives.MMRNode(h));
  const root = new primitives.MerkleMountainView(range).getRoot();
  if (Buffer.from(root).toString("hex") !== Buffer.from(mmr.mmrRoot.objectdata).toString("hex")) problems.push("MMR root built from the stored hashes differs from the stored root");
  return problems;
}
