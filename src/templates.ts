import type { KeyRef } from "./keys.js";
import type { ItemKind } from "./pass-format.js";

export type Field = { ref: KeyRef; label: string; value: string };
export type Template = {
  id: string;
  kind: ItemKind;
  title: string;
  /** Clearly fake issuer display name, stored in the `credential.issuername` leaf. */
  issuerName: string;
  /** Default issuer: an existing VRSCTEST identity in the local wallet. */
  defaultIssuer: { name: string; address: string };
  /** Key for the portrait leaf, if the template has a photo. */
  photoKey?: KeyRef;
  validYears: number;
  fields: Field[];
};

const VERIFICATION = { name: "verification@", address: "iLDXrgGXHxQRaQ9x7AAWKortf7T98YZ1Tn" };
const EUROID = { name: "EuroID@", address: "iKRE7st4oxm11pn5eUdz6UC8ApKmrU2yLr" };
const TEST1 = { name: "test1@", address: "i3ZLu4jgD78KBQnPdncBzRJh326GVMjmFC" };
const TEST2 = { name: "test2@", address: "iQa13cLx5a4bB9nnd8EZPigrqLTsn75VrF" };
const TEST3 = { name: "test3@", address: "iCX6T7r8VMMfr94aEKHSWKmKRnjtin9XH9" };

/** Default recipient: a disposable VRSCTEST identity. Replace it with the test wallet's identity. */
export const DEFAULT_RECIPIENT = "iQjVunnXvHswZhmNnqT4ucbRmvDkr5hBAg";

const person: Field[] = [
  { ref: "IDENTITY_FIRSTNAME", label: "First name", value: "Alex" },
  { ref: "IDENTITY_LASTNAME", label: "Last name", value: "Sample" },
];

export const TEMPLATES: Template[] = [
  {
    id: "uk-driving-licence", kind: "credential", title: "UK driving licence (test)",
    issuerName: "TEST Driving Licence Agency (not real)", defaultIssuer: VERIFICATION,
    photoKey: "IDENTITY_DRIVINGLICENCE_FACE", validYears: 10,
    fields: [
      ...person,
      { ref: "IDENTITY_DRIVINGLICENCE_DATEOFBIRTH", label: "Date of birth", value: "1990-04-12" },
      { ref: "IDENTITY_DRIVINGLICENCE_IDNUMBER", label: "Licence number", value: "SAMPL904120A99ZZ" },
      { ref: "drivinglicence.issuenumber", label: "Issue number", value: "01" },
      { ref: "IDENTITY_DRIVINGLICENCE_CATEGORY", label: "Categories", value: "AM, A, B, BE, F, K" },
      { ref: "IDENTITY_DRIVINGLICENCE_ADDRESS_STREET1", label: "Address", value: "1 Test Street" },
      { ref: "IDENTITY_DRIVINGLICENCE_ADDRESS_CITY", label: "City", value: "Testford" },
      { ref: "IDENTITY_DRIVINGLICENCE_ADDRESS_POSTCODE", label: "Postcode", value: "TE1 1ST" },
      { ref: "IDENTITY_DRIVINGLICENCE_ISSUINGCOUNTRY", label: "Issuing country", value: "GB" },
    ],
  },
  {
    id: "uk-passport", kind: "credential", title: "UK passport (test)",
    issuerName: "TEST Passport Office (not real)", defaultIssuer: VERIFICATION,
    photoKey: "IDENTITY_PASSPORT_FACE", validYears: 10,
    fields: [
      ...person,
      { ref: "IDENTITY_PASSPORT_DATEOFBIRTH", label: "Date of birth", value: "1990-04-12" },
      { ref: "IDENTITY_PASSPORT_IDNUMBER", label: "Passport number", value: "000000001" },
      { ref: "IDENTITY_NATIONALITY", label: "Nationality", value: "British citizen" },
      { ref: "passport.placeofbirth", label: "Place of birth", value: "Testford" },
      { ref: "IDENTITY_GENDER", label: "Sex", value: "X" },
      { ref: "IDENTITY_PASSPORT_ISSUINGCOUNTRY", label: "Issuing country", value: "GBR" },
    ],
  },
  {
    id: "nl-passport", kind: "credential", title: "Dutch passport (test)",
    issuerName: "TEST Paspoortdienst (niet echt)", defaultIssuer: EUROID,
    photoKey: "IDENTITY_PASSPORT_FACE", validYears: 10,
    fields: [
      { ref: "IDENTITY_FIRSTNAME", label: "Voornamen", value: "Sanne" },
      { ref: "IDENTITY_LASTNAME", label: "Achternaam", value: "de Proef" },
      { ref: "IDENTITY_PASSPORT_DATEOFBIRTH", label: "Geboortedatum", value: "1995-09-30" },
      { ref: "IDENTITY_PASSPORT_IDNUMBER", label: "Documentnummer", value: "XX0000001" },
      { ref: "IDENTITY_NATIONALITY", label: "Nationaliteit", value: "Nederlandse" },
      { ref: "passport.placeofbirth", label: "Geboorteplaats", value: "Teststad" },
      { ref: "IDENTITY_GENDER", label: "Geslacht", value: "V" },
      { ref: "IDENTITY_PASSPORT_ISSUINGCOUNTRY", label: "Land van afgifte", value: "NLD" },
    ],
  },
  {
    id: "gym-membership", kind: "credential", title: "Gym membership (test)",
    issuerName: "TEST Gym Club (not real)", defaultIssuer: TEST1, photoKey: "visual.photo", validYears: 1,
    fields: [
      ...person,
      { ref: "membership.club", label: "Club", value: "Test Gym Club" },
      { ref: "membership.number", label: "Membership number", value: "GYM-000123" },
      { ref: "membership.tier", label: "Tier", value: "Off-peak" },
      { ref: "membership.homebranch", label: "Home branch", value: "Testford Central" },
    ],
  },
  {
    id: "student-card", kind: "credential", title: "Student card (test)",
    issuerName: "TEST University (not real)", defaultIssuer: TEST2, photoKey: "visual.photo", validYears: 1,
    fields: [
      ...person,
      { ref: "student.institution", label: "Institution", value: "Test University" },
      { ref: "student.number", label: "Student number", value: "S0001234" },
      { ref: "student.course", label: "Course", value: "BSc Test Engineering" },
      { ref: "student.year", label: "Year", value: "2" },
      { ref: "IDENTITY_DATEOFBIRTH", label: "Date of birth", value: "2004-02-29" },
    ],
  },
  {
    id: "rail-card", kind: "credential", title: "Rail card (test)",
    issuerName: "TEST Rail Cards (not real)", defaultIssuer: TEST3, validYears: 1,
    fields: [
      ...person,
      { ref: "railcard.type", label: "Railcard", value: "16-25 Railcard" },
      { ref: "railcard.number", label: "Railcard number", value: "RC 0000 0000 01" },
      { ref: "IDENTITY_DATEOFBIRTH", label: "Date of birth", value: "2004-02-29" },
    ],
  },
  {
    id: "humanpass", kind: "pass", title: "HumanPass",
    issuerName: "TEST HumanPass Issuer (not real)", defaultIssuer: VERIFICATION, validYears: 1,
    fields: [
      // The leaves of the real HumanPass (Valu's testnet issuer): real human and over 21, nothing else.
      { ref: "pass.realhuman", label: "Real human", value: "true" },
      { ref: "IDENTITY_OVER21", label: "Over 21", value: "true" },
    ],
  },
  {
    id: "gym-pass", kind: "pass", title: "Gym pass (test)",
    issuerName: "TEST Gym Club (not real)", defaultIssuer: TEST1, validYears: 1,
    fields: [
      { ref: "membership.club", label: "Club", value: "Test Gym Club" },
      { ref: "membership.tier", label: "Access", value: "Off-peak" },
      { ref: "pass.validfor", label: "Valid for", value: "All Testford branches" },
    ],
  },
  {
    id: "student-pass", kind: "pass", title: "Student pass (test)",
    issuerName: "TEST University (not real)", defaultIssuer: TEST2, validYears: 1,
    fields: [
      { ref: "student.institution", label: "Institution", value: "Test University" },
      { ref: "pass.validfor", label: "Valid for", value: "Enrolled student 2026/27" },
    ],
  },
];

export function getTemplate(id: string): Template {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`Unknown template ${id}`);
  return t;
}

/** Extra standard keys used by the "about 30 fields" stress case. */
export const STRESS_FIELDS: Field[] = [
  ["IDENTITY_MIDDLENAME", "Middle name", "Tester"], ["IDENTITY_EMAIL", "Email", "alex.sample@example.invalid"],
  ["IDENTITY_PHONENUMBER", "Phone", "+44 7700 900000"], ["IDENTITY_HEIGHT", "Height", "175 cm"],
  ["IDENTITY_EYECOLOR", "Eye colour", "Grey"], ["IDENTITY_WEIGHT", "Weight", "70 kg"],
  ["IDENTITY_ETHNICITY", "Ethnicity", "Not stated"], ["IDENTITY_HOMEADDRESS_STREET1", "Home street 1", "1 Test Street"],
  ["IDENTITY_HOMEADDRESS_STREET2", "Home street 2", "Flat 2"], ["IDENTITY_HOMEADDRESS_CITY", "Home city", "Testford"],
  ["IDENTITY_HOMEADDRESS_REGION", "Home region", "Testshire"], ["IDENTITY_HOMEADDRESS_POSTCODE", "Home postcode", "TE1 1ST"],
  ["IDENTITY_HOMEADDRESS_COUNTRY", "Home country", "GB"], ["IDENTITY_IDNUMBER_VALUE", "ID number", "ID-0001"],
  ["IDENTITY_IDNUMBER_TYPE", "ID number type", "Test"], ["IDENTITY_ACCOUNT_ID", "Account ID", "acct-0001"],
  ["IDENTITY_ACCOUNT_STATUS", "Account status", "approved"], ["IDENTITY_VERIFICATION_STATUS", "Verification", "verified"],
].map(([ref, label, value]) => ({ ref: ref as KeyRef, label, value }));
