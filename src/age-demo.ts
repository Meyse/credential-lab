/**
 * The age check demo site (public/age.html, route /demo/age): a fictional shop asks a wallet user
 * "are you 21 or older?" with a QR code and unlocks when a HumanPass answers yes.
 *
 * One session = one signed data request (ask "prove-21", ATTESTATION + PARTIAL_DATA) with its own response
 * address. The wallet's answer is verified by response.ts like any share response; this module only turns the
 * stored result into the site's three answers (waiting, approved, refused) and exposes nothing else of it.
 */
import QRCode from "qrcode";
import { AGE_ISSUERS } from "./config.js";
import { keyId } from "./keys.js";
import { makeAsk, readManifest, type AskInput } from "./make.js";
import { responseState, type ResponseState } from "./response-store.js";
import { getIdentity } from "./rpc.js";

export const AGE_ASK = "prove-21";
/** The least data the wallet on main accepts: only the two requested fields leave the wallet. */
export const AGE_REQUEST: AskInput = { template: AGE_ASK, requestType: "ATTESTATION", dataType: "PARTIAL_DATA", response: "post" };

const OVER21 = () => keyId("IDENTITY_OVER21");
const REALHUMAN = () => keyId("pass.realhuman");

/** What the site learns: 21+ yes or no, and real human yes or no. Never anything else. */
export type AgeOutcome =
  | { state: "waiting" | "checking" }
  | { state: "approved"; over21: true; realHuman: true }
  | { state: "refused"; why: "under21" | "not-verified" };

/**
 * Turns a stored response into the site's answer. Approved only when every check of the response holds (the
 * responder's signature, the answer is for this request, the details decrypt, the issuer signature, the MMR proof,
 * the shared fields are the requested ones), one HumanPass was shared, its issuer is allowed, and both leaves say "true".
 * `allowed`: i-addresses of the accepted issuers.
 */
export function ageOutcome(result: ResponseState, allowed: ReadonlySet<string>): AgeOutcome {
  if (result.state !== "received") return { state: result.state };
  const cred = result.credentials.length === 1 ? result.credentials[0] : undefined;
  if (!result.allPass || !cred || !allowed.has(cred.issuer.address)) return { state: "refused", why: "not-verified" };
  const value = (key: string) => cred.fields.find((f) => f.key === key)?.value;
  const over21 = value(OVER21());
  const realHuman = value(REALHUMAN());
  if (over21 === "true" && realHuman === "true") return { state: "approved", over21: true, realHuman: true };
  if (over21 === "false") return { state: "refused", why: "under21" };
  return { state: "refused", why: "not-verified" };
}

let allowedSet: Promise<Set<string>> | undefined;
/** The accepted issuers as i-addresses (names are resolved once with the daemon; one that does not resolve is left out). */
export function allowedIssuers(entries: string[] = AGE_ISSUERS): Promise<Set<string>> {
  if (entries !== AGE_ISSUERS) return resolveIssuers(entries);
  allowedSet ??= resolveIssuers(entries);
  allowedSet.catch(() => { allowedSet = undefined; });
  return allowedSet;
}
async function resolveIssuers(entries: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const e of entries) {
    if (/^i[1-9A-HJ-NP-Za-km-z]{33}$/.test(e)) { out.add(e); continue; }
    try { out.add((await getIdentity(e)).identity.identityaddress); } catch { /* an unknown name accepts nobody */ }
  }
  return out;
}

/** Starts a session: a signed request, its deeplink and a QR code (SVG data URL, large modules, no quiet-zone padding: the page adds it). */
export async function startAgeSession() {
  const m = await makeAsk(AGE_REQUEST);
  const qr = await QRCode.toString(m.deeplink, { type: "svg", errorCorrectionLevel: "L", margin: 0 });
  return { id: m.id, deeplink: m.deeplink, qr: `data:image/svg+xml;base64,${Buffer.from(qr).toString("base64")}` };
}

/** The site's answer for a session. Throws for an ID that is not an age session of this tool. */
export async function ageSessionOutcome(id: string): Promise<AgeOutcome> {
  const m = readManifest(id);
  if (m.type !== "ask" || m.template !== AGE_ASK) throw new Error("not an age session");
  return ageOutcome(responseState(id), await allowedIssuers());
}
