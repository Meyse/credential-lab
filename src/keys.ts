import * as P from "verus-typescript-primitives";

/** Namespace for keys that have no standard VDXF key. Derived with `getvdxfid "vrsc::credentiallab.test.<name>"`. */
export const TEST_NAMESPACE = "vrsc::credentiallab.test";

/** Derived test keys. `pnpm check` re-derives each one with the daemon and fails on a mismatch. */
export const DERIVED_KEYS = {
  "credential.issuedate": "i3xyz8HFPt16vF7DU7bftau5aHQE476KSD",
  "credential.expirydate": "iHBxcWSj7ayGcEjsiHAzycRxAJpdCAk2EL",
  "credential.issuername": "iBzCcruLKVKubVqSfv8R5M1f9Dd8KT5xnX",
  "credential.templateid": "i5jdEbTuVP6hiVbof1kAEnsPz7dDcx7j5L",
  "passport.placeofbirth": "iGmZifMfogBC8y8TKSvmUebuXjdBJJtMnS",
  "drivinglicence.issuenumber": "i6pcVDFK4UTYtXmB3YnL9ZFaEC6TkAGdsC",
  "membership.number": "iEjwHpfQNgPGxbTK18YPAMccEbFv98wuxR",
  "membership.club": "iENEJGWNwbYw9vDuTRoB6PswDnwNhs2oV6",
  "membership.tier": "iCtbQJzjN58Z9hrcB6zeKz3Mydgk2a59R8",
  "membership.homebranch": "iJmk1bBw86UsBN1giVdUQfLEQdLAKcZpnu",
  "student.number": "iFstmU5ZoLqy3kZAJck4Fzvc7Hg6UGtnot",
  "student.institution": "iAdNenhqsHU3C9PHaLio6mvx1UCqzyxKMs",
  "student.course": "i5rwDWKY1Szi6cYhq4cWn8L6Cwbuqaa1cT",
  "student.year": "iLZg9JZRq7MK4BnX9GnyYLt1wbNvHMRQAF",
  "railcard.type": "iLk1hBpj8ucrhzjmeEG6MAgmuD1EwnsTgV",
  "railcard.number": "iHczT8r35abEJpJe21NVXD714YDK9EV38v",
  "pass.kind": "iDTZUXv3dpJMVPuuZ9dp5uixUSeLrzxkY9",
  "pass.realhuman": "iEZpGqf2LPJhsJ9F8gktPb1iNR7ttAHUdJ",
  "pass.validfor": "iMKqcJ4KM3qR4vkXm2UTpgNHxxKFZ6ZVTR",
  "visual.cardcolour": "iAbuH3xyPkxu5jn1VbVdy83ZYQhD3RboNE",
  "visual.issuerlogo": "iJfEpQS2WbSAmJ3JzGwznV8c66Yyuz1yJH",
  "visual.photo": "i4tzv15EGw5pafsuFZdRMyYQ7R8jMneVcL",
} as const;
export type DerivedKeyName = keyof typeof DERIVED_KEYS;

type StdName = { [K in keyof typeof P]: K extends `IDENTITY_${string}` | `ATTESTATION_${string}` ? K : never }[keyof typeof P];

/** A field key: a standard library key name (IDENTITY_*, ATTESTATION_*) or a derived test key name. */
export type KeyRef = StdName | DerivedKeyName;

export function keyId(ref: KeyRef): string {
  if (ref in DERIVED_KEYS) return DERIVED_KEYS[ref as DerivedKeyName];
  const entry = (P as any)[ref];
  if (!entry?.vdxfid) throw new Error(`No standard VDXF key ${ref}`);
  return entry.vdxfid as string;
}

export function keyName(ref: KeyRef): string {
  if (ref in DERIVED_KEYS) return `${TEST_NAMESPACE}.${ref}`;
  return (P as any)[ref].qualifiedname?.name ?? ref;
}
