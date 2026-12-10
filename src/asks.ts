import { buildLeaves } from "./attestation.js";
import { keyId, type KeyRef } from "./keys.js";
import type { UserDataAsk } from "./request.js";
import { getTemplate } from "./templates.js";
import { DEFAULT_VISUALS } from "./visuals.js";

/**
 * Request templates for the other direction: a verifier asks the wallet to share data (UserDataRequest).
 * `matches` names the credential template that answers the request. `search` keys find the credential
 * (today's wallet matches on the first one); `partial` keys are the requested keys of the PARTIAL_DATA variant.
 * Every key must be a leaf of the matching credential: a unit test and `pnpm check` prove it.
 */
export type AskTemplate = { id: string; title: string; defaultSigner: string; matches: string; search: KeyRef[]; partial: KeyRef[]; ask: Pick<UserDataAsk, "requestType" | "dataType"> };

const VERIFIER = "iLDXrgGXHxQRaQ9x7AAWKortf7T98YZ1Tn";

export const ASKS: AskTemplate[] = [
  { id: "prove-18", title: "Prove you are 18+", defaultSigner: VERIFIER, matches: "humanpass",
    search: ["IDENTITY_OVER18"], partial: ["IDENTITY_OVER18"], ask: { requestType: "CREDENTIAL", dataType: "FULL_DATA" } },
  { id: "first-last-name", title: "Share first name and last name", defaultSigner: VERIFIER, matches: "uk-passport",
    search: ["IDENTITY_FIRSTNAME", "IDENTITY_LASTNAME"], partial: ["IDENTITY_FIRSTNAME", "IDENTITY_LASTNAME"], ask: { requestType: "CREDENTIAL", dataType: "FULL_DATA" } },
  { id: "whole-driving-licence", title: "Share the whole driving licence", defaultSigner: VERIFIER, matches: "uk-driving-licence",
    search: ["IDENTITY_DRIVINGLICENCE_IDNUMBER"], partial: ["IDENTITY_FIRSTNAME", "IDENTITY_LASTNAME", "IDENTITY_DRIVINGLICENCE_DATEOFBIRTH", "IDENTITY_DRIVINGLICENCE_IDNUMBER"],
    ask: { requestType: "CREDENTIAL", dataType: "FULL_DATA" } },
];

/** Every request variant `make --all` writes. Today's wallet accepts only CREDENTIAL + FULL_DATA. */
export const ASK_VARIANTS = [
  { requestType: "CREDENTIAL", dataType: "FULL_DATA" },
  { requestType: "ATTESTATION", dataType: "FULL_DATA" },
  { requestType: "ATTESTATION", dataType: "PARTIAL_DATA" },
] as const;

/** What today's wallet validator (userDataRequestValidator.js) accepts. */
export const walletAccepts = (a: Pick<UserDataAsk, "requestType" | "dataType">) => a.requestType === "CREDENTIAL" && a.dataType === "FULL_DATA";

export function getAsk(id: string): AskTemplate {
  const a = ASKS.find((x) => x.id === id);
  if (!a) throw new Error(`Unknown request template ${id}`);
  return a;
}

/** The search keys and requested keys (i-addresses) of one request variant. */
export function askKeys(id: string, dataType: UserDataAsk["dataType"]): { search: string[]; requested: string[] } {
  const a = getAsk(id);
  return { search: a.search.map(keyId), requested: dataType === "PARTIAL_DATA" ? a.partial.map(keyId) : [] };
}

/**
 * Keys of a request that its matching credential does not contain. Empty when the request can be answered.
 * `leafKeys` are the keys of the saved credential (`check` passes them); without them the template's default leaves are used.
 */
export function askKeyProblems(id: string, search: string[], requested: string[], leafKeys?: Iterable<string>): string[] {
  const t = getTemplate(getAsk(id).matches);
  const leaves = buildLeaves({ template: t, fields: t.fields, issuer: { address: "", fqn: "" }, recipientLeaf: "", issueDate: "", expiryDate: "", visuals: DEFAULT_VISUALS[t.id] }, "");
  const have = new Set(leafKeys ?? leaves.map((l) => l.key));
  return [...search.map((k) => ["search", k]), ...requested.map((k) => ["requested", k])].filter(([, k]) => !have.has(k)).map(([kind, k]) => `${kind} key ${k} is not in ${t.id}`);
}
