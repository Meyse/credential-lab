# credential-lab

A local tool that makes signed **test** credentials, passes and data requests on
**VRSCTEST** and gives each one as a QR code and a `verus://` deeplink. Use it to
test how a wallet receives, shows and shares credentials.

VRSCTEST only. The tool refuses to run when the daemon is not VRSCTEST: the only
way to get the RPC credentials (`src/rpc.ts`) first asks the daemon for its chain
and stops unless it is VRSCTEST, so no RPC path (make, check, compat, the server)
can skip the check. All names and values are test data. Issuer display names say
"TEST … (not real)".

## Start

Needs Node 22, pnpm through Corepack, and the VRSCTEST daemon running on this Mac
(`~/dev/verus-cli/verus -chain=vrsctest`). The tool does not start, stop or
configure the daemon.

```sh
nvm use
corepack pnpm install --frozen-lockfile
corepack pnpm start          # http://127.0.0.1:8790
```

The tool reads the RPC user, password and port from the daemon's own config
(`~/Library/Application Support/Komodo/vrsctest/vrsctest.conf`, or `VRSCTEST_CONF`)
at run time. It never prints or stores them.

### Commands

| Command | What it does |
| --- | --- |
| `pnpm start` | Server and page. Binds to `127.0.0.1:8790` (`HOST`, `PORT`). |
| `pnpm make --template <id> [--recipient <id>] [--issuer <id>] [--bad <case>] [--set KEY=value]` | Makes one credential or pass without the page. |
| `pnpm make --ask <id> [--request-type CREDENTIAL\|ATTESTATION] [--data-type FULL_DATA\|PARTIAL_DATA]` | Makes one data request. |
| `pnpm make --all [--recipient <id>]` | Every template, every bad case, every request in its three variants. |
| `pnpm check [--id <output id>]` | Proves each output (see below). Exit code 1 if any output is not as expected. |
| `pnpm compat` | Reads every output with the wallet's installed library versions, runs the wallet's own validator files on it, and reports accept or reject per output. Exit code 1 on any difference, unexpected verdict or error. |
| `pnpm pins` | Reports when a pinned Verus library commit is behind the remote head. |
| `pnpm test` | Offline unit tests (no daemon). |

`--bad` (and `badCase` in the API) takes only the names in the bad-case table; any
other value fails with a clear message. Each output goes to `out/<id>/`: `manifest.json`, `deeplink.txt`, `qr.png` and,
for credentials, `data.hex` (the hosted data). `out/` is not committed.

## What each template makes

Every credential and pass is an **attestation**, the format Valu's "Create
Attestation" tab makes:

1. The issuer signs the field leaves as an MMR with daemon `signdata`
   (`createmmr: true`, one `mmrdata` entry per field, random salt per leaf).
   Each entry is **nested**: `{vdxfdata: {DataDescriptor: {label: <VDXF key>,
   mimetype, objectdata}}}`, so the key is inside the signed leaf bytes (see
   "Field binding" below). Signing is free; no transaction.
2. The hosted data is one `DataDescriptor` (no mimetype) whose object data is a
   `VdxfUniValue` of `[MMRDescriptor, SignatureData]`. It is served as hex text at
   `<origin>/data/<id>`. The wallet hex-decodes it and checks its SHA-256.
3. The deeplink is a signed, testnet `GenericRequest` with two details:
   an `AuthenticationRequest` with a `REQUIRED_ID` recipient constraint, then a
   Data Packet with `FLAG_FOR_TRANSMITTAL_TO_USER | FLAG_HAS_URL_FOR_DOWNLOAD` and
   one signable object: `CrossChainDataRef(URLRef{url, data hash})`.

Every attestation carries the five labels the wallet requires
(`ATTESTATION_NAME`, `ATTESTATION_TYPE`, `ATTESTATION_ID`, `IDENTITY_ATTESTOR`,
`IDENTITY_ATTESTATION_RECIPIENT`), plus issuer name, template id, issue date,
expiry date, card colour and logo, then the template fields.

| Template | Kind | Default issuer | Fields |
| --- | --- | --- | --- |
| `uk-driving-licence` | credential | `verification@` | name, date of birth, licence number, issue number, categories, address, city, postcode, issuing country, photo |
| `uk-passport` | credential | `verification@` | name, date of birth, passport number, nationality, place of birth, sex, issuing country, photo |
| `nl-passport` | credential | `EuroID@` | same as UK passport, Dutch labels and values, photo |
| `gym-membership` | credential | `test1@` | name, club, membership number, tier, home branch, photo |
| `student-card` | credential | `test2@` | name, institution, student number, course, year, date of birth, photo |
| `rail-card` | credential | `test3@` | name, railcard type, railcard number, date of birth |
| `humanpass` | pass | `verification@` | real human, over 18, over 21 |
| `gym-pass` | pass | `test1@` | club, access tier, valid for |
| `student-pass` | pass | `test2@` | institution, valid for |

The page lets you pick any wallet identity as issuer and edit every value. The
default recipient is `TestAlice@` (`iQjVunnXvHswZhmNnqT4ucbRmvDkr5hBAg`). Set it
to the test wallet's identity.

### Data requests (the other direction)

Signed `GenericRequest` with one `UserDataRequest`, `encryptResponseToAddress` =
the first Sapling address in the daemon wallet. When the daemon wallet has no
Sapling address, making a request fails with a clear message (the tool does not
add one).

| Request | Answered by | Search keys | Requested keys (partial variant) |
| --- | --- | --- | --- |
| `prove-18` | `humanpass` | `IDENTITY_OVER18` | `IDENTITY_OVER18` |
| `first-last-name` | `uk-passport` (any credential with names) | `IDENTITY_FIRSTNAME`, `IDENTITY_LASTNAME` | the same two |
| `whole-driving-licence` | `uk-driving-licence` | `IDENTITY_DRIVINGLICENCE_IDNUMBER` | first name, last name, licence date of birth, licence number |

Every key is a leaf of the credential that answers the request; a unit test and
`pnpm check` prove it for every request and variant. Today's wallet matches a
credential on the first search key only.

Each request comes in three variants. The page labels them the same way.

| Variant | Today's wallet |
| --- | --- |
| `CREDENTIAL` + `FULL_DATA` (default) | **accepts** |
| `ATTESTATION` + `FULL_DATA` | refuses: "Only credential user data requests are supported on mobile." |
| `ATTESTATION` + `PARTIAL_DATA` | refuses (same message) |

`pnpm compat` runs the wallet's own validator files on each request and prints
the verdict. Each manifest records `walletAccepts`.

Known gap (read from wallet source, not run on a device): the wallet validator
requires each search value to be a binary `Buffer`, but the wallet's matcher
(`userDataRequestDetailsHandler.js`) matches a credential only when the value is
`""` or equals the leaf text. So a request that today's validator accepts may
still find no stored credential.

### Bad cases

| Case | What changes | `check` must report |
| --- | --- | --- |
| `expired` | issue date two years ago, expiry yesterday | fail: `expired` |
| `wrong-recipient` | the recipient leaf names `alice@` (or `test3@` when the recipient is `alice@`), the request constraint names the recipient | fail: `recipient-mismatch` |
| `broken-signature` | one byte of the issuer signature flipped (data hash matches the broken data) | fail: `credential-signature-invalid` |
| `wrong-hash` | the data hash in the deeplink has one byte flipped | fail: `data-hash-mismatch` |
| `long-names` | first name 131 and last name 167 characters | pass (stress case) |
| `many-fields` | 18 extra standard identity fields (about 30 data fields, 40 leaves) | pass (stress case) |
| `no-photo` | no photo leaf | pass (stress case) |

## What `check` proves

A good output must give no failure reason. A bad case must fail for exactly its
intended reason and for no other. A verifier that throws or errors gives
`verifier-error:*`, never a signature verdict.

For each output: `deeplink.txt` and the decoded `qr.png` equal the manifest's
deeplink; parse the deeplink back (and re-encode it to the same string); verify
the request signature with `verusid-ts-client` **and** daemon `verifysignature`.

For a credential or pass: the URL in the deeplink equals the manifest's; fetch the
hosted data over HTTP (any answer but 200 fails; only when the server is not
running does it read the local copy); re-compute its SHA-256 and compare it with
the hash in the deeplink; parse the MMR and signature; verify the issuer
signature over the MMR root with the library **and** daemon `verifysignature`;
check the stored leaf-hash vector the way the wallet does (`validateMmr.js`:
one hash per leaf, each equal to SHA-256 of leaf bytes + salt, root built from
the hashes equal to the stored root); re-compute the root with daemon `signdata`
(free); every leaf is nested (key signed); the required labels; a pass has its
`pass.kind` leaf; the recipient leaf equals the request's `REQUIRED_ID`
recipient; the expiry date.

For a data request: the request is valid, it has an encryption address, every
search and requested key is a leaf of the credential that answers it, and a
partial request names at least one requested key.

It also re-derives every test key with `getvdxfid`.

## Provisional choices

These have no agreed format yet. Each lives in one module.

- **Pass format** (`src/pass-format.ts`). A pass is a normal signed attestation.
  `ATTESTATION_TYPE` is `pass/<kind>` (credentials use `credential/<template>`),
  plus a `pass.kind` leaf. Claims are short yes/no or tier values.
- **Card visuals** (`src/visuals.ts`). Card colour (`visual.cardcolour`,
  `#RRGGBB`) and issuer logo (`visual.issuerlogo`, short monogram text) are
  signed text leaves. The photo is a signed `image/png` leaf (a 48×60 synthetic
  grey placeholder, sent through `signdata` `serializedbase64`). Driving licence
  and passports use the standard `IDENTITY_*_FACE` keys; other templates use
  `visual.photo`.
- **No encryption of leaves.** Valu's tab passes `encrypttoaddress`; the daemon
  then returns the same plain `mmrdescriptor` plus encrypted copies. The wallet
  reads the plain one, so the tool does not encrypt.
- **Recipient leaf** holds the recipient i-address; **attestor leaf** holds the
  issuer's fully qualified name (as Valu's tab does).
- **Request variants**: `CREDENTIAL` + `FULL_DATA` is the default because today's
  wallet accepts only that. The `ATTESTATION` variants stay for the planned
  wallet support.

## Field binding

The daemon's MMR hashes each leaf as `SHA256(objectdata + salt)`. The leaf's
`label` (the VDXF key) and `mimetype` are **not** part of that hash. With the flat
`mmrdata` shape (`{label, mimetype, message}`, the shape Valu's generator uses) a
leaf shared on its own (for example "over 18") proves the value and the issuer,
but not which field the value belongs to: the key can be changed without
breaking the proof.

`signdata` also takes a nested entry: `{vdxfdata: {DataDescriptor: {label,
mimetype, objectdata}}}`. Its leaf bytes are the serialized inner DataDescriptor,
so the key and mimetype are inside the hash. Tested on VRSCTEST for text and
`image/png` leaves. Today's wallet reads both shapes: the share and display paths
look for the nested DataDescriptor first and fall back to the flat one, and some
paths (`ViewAttestation`, `LoginReceiveAttestation`, `LoginShareAttestation`) read
only the nested shape. `validateMmr.js` works on any leaf bytes. `pnpm compat`
runs it on every output. So the tool signs nested leaves, and `check` fails an
output with a flat leaf (`leaf-key-not-signed`).

Open question for Valu: should every issuer (Valu's generator included) use the
nested shape, and should the wallet refuse flat leaves in partial shares?

## Derived test keys

Fields without a standard key use keys derived with
`getvdxfid "vrsc::credentiallab.test.<name>"`. `pnpm check` re-derives each one.

| Name | VDXF key |
| --- | --- |
| `credential.issuedate` | `i3xyz8HFPt16vF7DU7bftau5aHQE476KSD` |
| `credential.expirydate` | `iHBxcWSj7ayGcEjsiHAzycRxAJpdCAk2EL` |
| `credential.issuername` | `iBzCcruLKVKubVqSfv8R5M1f9Dd8KT5xnX` |
| `credential.templateid` | `i5jdEbTuVP6hiVbof1kAEnsPz7dDcx7j5L` |
| `passport.placeofbirth` | `iGmZifMfogBC8y8TKSvmUebuXjdBJJtMnS` |
| `drivinglicence.issuenumber` | `i6pcVDFK4UTYtXmB3YnL9ZFaEC6TkAGdsC` |
| `membership.number` | `iEjwHpfQNgPGxbTK18YPAMccEbFv98wuxR` |
| `membership.club` | `iENEJGWNwbYw9vDuTRoB6PswDnwNhs2oV6` |
| `membership.tier` | `iCtbQJzjN58Z9hrcB6zeKz3Mydgk2a59R8` |
| `membership.homebranch` | `iJmk1bBw86UsBN1giVdUQfLEQdLAKcZpnu` |
| `student.number` | `iFstmU5ZoLqy3kZAJck4Fzvc7Hg6UGtnot` |
| `student.institution` | `iAdNenhqsHU3C9PHaLio6mvx1UCqzyxKMs` |
| `student.course` | `i5rwDWKY1Szi6cYhq4cWn8L6Cwbuqaa1cT` |
| `student.year` | `iLZg9JZRq7MK4BnX9GnyYLt1wbNvHMRQAF` |
| `railcard.type` | `iLk1hBpj8ucrhzjmeEG6MAgmuD1EwnsTgV` |
| `railcard.number` | `iHczT8r35abEJpJe21NVXD714YDK9EV38v` |
| `pass.kind` | `iDTZUXv3dpJMVPuuZ9dp5uixUSeLrzxkY9` |
| `pass.realhuman` | `iEZpGqf2LPJhsJ9F8gktPb1iNR7ttAHUdJ` |
| `pass.validfor` | `iMKqcJ4KM3qR4vkXm2UTpgNHxxKFZ6ZVTR` |
| `visual.cardcolour` | `iAbuH3xyPkxu5jn1VbVdy83ZYQhD3RboNE` |
| `visual.issuerlogo` | `iJfEpQS2WbSAmJ3JzGwznV8c66Yyuz1yJH` |
| `visual.photo` | `i4tzv15EGw5pafsuFZdRMyYQ7R8jMneVcL` |

All other fields use the standard keys from `verus-typescript-primitives`
(`IDENTITY_FIRSTNAME`, `IDENTITY_DRIVINGLICENCE_IDNUMBER`, `IDENTITY_OVER18`, …).
The page shows the key name and i-address under each field.

## How a phone or simulator reaches the hosted data

The data URL inside each deeplink is `PUBLIC_ORIGIN/data/<id>`. The URL is part
of the signed request, so set the origin **before** you make the output.

| Device | Start with | Notes |
| --- | --- | --- |
| iOS simulator on this Mac | `pnpm start` | Default origin `http://127.0.0.1:8790` works. |
| Android emulator | `PUBLIC_ORIGIN=http://10.0.2.2:8790 pnpm start` | `10.0.2.2` is the host loopback inside the emulator. Emulator on another machine: use `adb reverse tcp:8790 tcp:8790` and the default origin, or a LAN origin as below. |
| Physical phone on the LAN | `HOST=0.0.0.0 PUBLIC_ORIGIN=http://<mac-lan-ip>:8790 pnpm start` | Only `GET /data/<id>` answers other machines; the page and make/check routes answer only `127.0.0.1`. |

The page and the make/check routes also refuse a request whose `Host` header is
not `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>` (stops DNS
rebinding), and an API request whose `Origin` or `Sec-Fetch-Site` header shows
another web page. So a web page open in a browser on this Mac cannot make the
tool sign. Callers without those headers (`curl`, scripts) still work. Open the
page at `http://127.0.0.1:8790`.

The wallet may refuse plain `http://` URLs outside development builds. If so, put
an HTTPS tunnel or proxy in front of `/data/` only, and set `PUBLIC_ORIGIN` to it.

## Library pins

`verus-typescript-primitives`, `verusid-ts-client` and `verusd-rpc-ts-client` are
pinned to full commit hashes (the remote heads on 2026-12-10) in `package.json`
and in the `pnpm-workspace.yaml` overrides. Run `pnpm pins` to see if a pin is
behind the remote head.

## Known limits

- The VRSCTEST chain check is cached for the life of the process (one `getinfo` per run). A daemon swapped for another chain while the server runs is not noticed until restart.
