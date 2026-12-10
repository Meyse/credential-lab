import { keyId } from "./keys.js";
import type { UserDataAsk } from "./request.js";

/** Request templates for the other direction: a verifier asks the wallet to share data (UserDataRequest). */
export type AskTemplate = { id: string; title: string; defaultSigner: string; ask: UserDataAsk };

export const ASKS: AskTemplate[] = [
  { id: "prove-18", title: "Prove you are 18+", defaultSigner: "iLDXrgGXHxQRaQ9x7AAWKortf7T98YZ1Tn",
    ask: { requestType: "ATTESTATION", dataType: "PARTIAL_DATA", keys: [keyId("IDENTITY_OVER18")], requestedKeys: [keyId("IDENTITY_OVER18")] } },
  { id: "first-last-name", title: "Share first name and last name", defaultSigner: "iLDXrgGXHxQRaQ9x7AAWKortf7T98YZ1Tn",
    ask: { requestType: "ATTESTATION", dataType: "PARTIAL_DATA", keys: [keyId("IDENTITY_FIRSTNAME"), keyId("IDENTITY_LASTNAME")], requestedKeys: [keyId("IDENTITY_FIRSTNAME"), keyId("IDENTITY_LASTNAME")] } },
  { id: "whole-driving-licence", title: "Share the whole driving licence", defaultSigner: "iLDXrgGXHxQRaQ9x7AAWKortf7T98YZ1Tn",
    ask: { requestType: "ATTESTATION", dataType: "FULL_DATA", keys: [keyId("IDENTITY_DRIVINGLICENCE")] } },
];

export function getAsk(id: string): AskTemplate {
  const a = ASKS.find((x) => x.id === id);
  if (!a) throw new Error(`Unknown request template ${id}`);
  return a;
}
