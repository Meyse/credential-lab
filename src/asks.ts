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
export type AskTemplate = {
  id: string; title: string; defaultSigner: string; matches: string; search: KeyRef[]; partial: KeyRef[]; ask: Pick<UserDataAsk, "requestType" | "dataType">;
  /** Search keys whose leaf must hold this text (UTF-8). The other search keys match any value. */
  searchText?: Partial<Record<KeyRef, string>>;
};

const VERIFIER = "iLDXrgGXHxQRaQ9x7AAWKortf7T98YZ1Tn";

export const ASKS: AskTemplate[] = [
  // The real HumanPass (Valu's testnet issuer) has the leaves name, type, pass kind, real human and over 21. This ask
  // finds it by its name and shares only over 21 and real human. PARTIAL_DATA is accepted by the wallet on main
  // (userDataRequestValidator.js), so the age site uses ATTESTATION + PARTIAL_DATA (see AGE_ASK in age-demo.ts).
  { id: "prove-21", title: "Prove you are 21+", defaultSigner: VERIFIER, matches: "humanpass",
    search: ["ATTESTATION_NAME"], searchText: { ATTESTATION_NAME: "HumanPass" }, partial: ["IDENTITY_OVER21", "pass.realhuman"],
    ask: { requestType: "CREDENTIAL", dataType: "FULL_DATA" } },
  { id: "first-last-name", title: "Share first name and last name", defaultSigner: VERIFIER, matches: "uk-passport",
    search: ["IDENTITY_FIRSTNAME", "IDENTITY_LASTNAME"], partial: ["IDENTITY_FIRSTNAME", "IDENTITY_LASTNAME"], ask: { requestType: "CREDENTIAL", dataType: "FULL_DATA" } },
  { id: "whole-driving-licence", title: "Share the whole driving licence", defaultSigner: VERIFIER, matches: "uk-driving-licence",
    search: ["IDENTITY_DRIVINGLICENCE_IDNUMBER"], partial: ["IDENTITY_FIRSTNAME", "IDENTITY_LASTNAME", "IDENTITY_DRIVINGLICENCE_DATEOFBIRTH", "IDENTITY_DRIVINGLICENCE_IDNUMBER"],
    ask: { requestType: "CREDENTIAL", dataType: "FULL_DATA" } },
];

/** Every request variant `make --all` writes. The wallet on main answers all three (CREDENTIAL + FULL_DATA on its old screens too). */
export const ASK_VARIANTS = [
  { requestType: "CREDENTIAL", dataType: "FULL_DATA" },
  { requestType: "ATTESTATION", dataType: "FULL_DATA" },
  { requestType: "ATTESTATION", dataType: "PARTIAL_DATA" },
] as const;

/** What the wallet validator (userDataRequestValidator.js on main) accepts: ATTESTATION or CREDENTIAL, FULL_DATA or PARTIAL_DATA. */
export const walletAccepts = (a: Pick<UserDataAsk, "requestType" | "dataType">) =>
  (a.requestType === "CREDENTIAL" || a.requestType === "ATTESTATION") && (a.dataType === "FULL_DATA" || a.dataType === "PARTIAL_DATA");

export function getAsk(id: string): AskTemplate {
  const a = ASKS.find((x) => x.id === id);
  if (!a) throw new Error(`Unknown request template ${id}`);
  return a;
}

/** The search keys and requested keys (i-addresses) of one request variant. */
export function askKeys(id: string, dataType: UserDataAsk["dataType"]): { search: string[]; requested: string[]; searchText: Record<string, string> } {
  const a = getAsk(id);
  const searchText = Object.fromEntries(Object.entries(a.searchText ?? {}).map(([ref, text]) => [keyId(ref as KeyRef), text as string]));
  return { search: a.search.map(keyId), requested: dataType === "PARTIAL_DATA" ? a.partial.map(keyId) : [], searchText };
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
