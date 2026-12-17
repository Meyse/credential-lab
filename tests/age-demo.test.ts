import { describe, expect, it } from "vitest";
import { GenericRequest, UserDataRequestOrdinalVDXFObject, UserDataRequestDetails } from "verus-typescript-primitives";
import { AGE_ASK, AGE_REQUEST, ageOutcome } from "../src/age-demo.js";
import { askKeys } from "../src/asks.js";
import { keyId } from "../src/keys.js";
import { userDataDetails } from "../src/request.js";
import type { ResponseResult } from "../src/response.js";

const TEST_ISSUER = "iLDXrgGXHxQRaQ9x7AAWKortf7T98YZ1Tn";
const VALU_ISSUER = "iRausUgB2qZBkGg9ooE1VmbDApvGLi7AZg";
const allowed = new Set([TEST_ISSUER, VALU_ISSUER]);

/** A stored response as response.ts writes it for a HumanPass shared with only over 21 and real human. */
function received(over: { over21?: string; realHuman?: string; issuer?: string; allPass?: boolean; credentials?: number }): ResponseResult {
  const cred = {
    issuer: { address: over.issuer ?? VALU_ISSUER, name: null }, checks: [],
    fields: [
      { key: keyId("IDENTITY_OVER21"), label: "Over 21", mimetype: "text/plain", value: over.over21 ?? "true" },
      { key: keyId("pass.realhuman"), label: "Real human", mimetype: "text/plain", value: over.realHuman ?? "true" },
    ],
  };
  return { id: "x", state: "received", receivedAt: 1, via: "post", bytes: 1, signer: null, encryption: "decrypted", checks: [], notes: [], allPass: over.allPass ?? true,
    credentials: Array.from({ length: over.credentials ?? 1 }, () => cred) };
}

describe("age site answer", () => {
  it("approves a verified HumanPass from either allowed issuer that says over 21 and real human", () => {
    expect(ageOutcome(received({ issuer: VALU_ISSUER }), allowed)).toEqual({ state: "approved", over21: true, realHuman: true });
    expect(ageOutcome(received({ issuer: TEST_ISSUER }), allowed)).toEqual({ state: "approved", over21: true, realHuman: true });
  });

  it("refuses over 21 false, with its own reason", () => {
    expect(ageOutcome(received({ over21: "false" }), allowed)).toEqual({ state: "refused", why: "under21" });
  });

  it("refuses a pass that fails any check, comes from another issuer, is not shared once, or is not a real human", () => {
    const notVerified = { state: "refused", why: "not-verified" };
    expect(ageOutcome(received({ allPass: false }), allowed)).toEqual(notVerified);
    expect(ageOutcome(received({ issuer: "iL7UfRGPUmyD9UPrwgsqAZkaAF3n1oWBhr" }), allowed)).toEqual(notVerified);
    expect(ageOutcome(received({ credentials: 0 }), allowed)).toEqual(notVerified);
    expect(ageOutcome(received({ credentials: 2 }), allowed)).toEqual(notVerified);
    expect(ageOutcome(received({ realHuman: "false" }), allowed)).toEqual(notVerified);
  });

  it("passes waiting and checking through", () => {
    expect(ageOutcome({ state: "waiting" }, allowed)).toEqual({ state: "waiting" });
    expect(ageOutcome({ state: "checking" }, allowed)).toEqual({ state: "checking" });
  });
});

describe("age request", () => {
  it("asks only over 21 and real human, and finds the pass by its name", () => {
    expect(AGE_ASK).toBe("prove-21");
    const k = askKeys(AGE_ASK, "PARTIAL_DATA");
    const request = new GenericRequest({ details: userDataDetails({ requestType: AGE_REQUEST.requestType!, dataType: "PARTIAL_DATA", keys: k.search, searchText: k.searchText, requestedKeys: k.requested }) } as any);
    const d = (request.details[0] as UserDataRequestOrdinalVDXFObject).data;
    expect(d.dataType.eq(UserDataRequestDetails.PARTIAL_DATA)).toBe(true);
    // The values are the worked example: the real HumanPass leaf keys from the Valu server, not recomputed.
    expect(d.requestedKeys).toEqual(["iAXYYrZaipc4DAmAKXUFYZxavsf6uBJqaj", "iEZpGqf2LPJhsJ9F8gktPb1iNR7ttAHUdJ"]);
    expect(d.searchDataKey).toHaveLength(1);
    expect(Buffer.from(Object.values(d.searchDataKey[0])[0] as Buffer).toString("utf8")).toBe("HumanPass");
  });
});
