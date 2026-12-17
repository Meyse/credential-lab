# credential-lab

A local test tool for the credential flows of Valu Wallet. It plays the two
parties the wallet talks to:

- an **issuer**, which gives the wallet a signed credential or pass;
- a **verifier**, which asks the wallet to share a credential and checks the answer.

Each output is a QR code and a `verus://` deeplink. Scan the QR code with the
wallet, or open the deeplink on the device.

**VRSCTEST only.** The tool signs with the identities of your local VRSCTEST
daemon. It refuses to run when the daemon is on another chain: the only way to
get the RPC credentials (`src/rpc.ts`) first asks the daemon for its chain and
stops unless it is VRSCTEST. All names and values are test data. Issuer display
names say "TEST … (not real)".

## The parts

| Part | Command | Use |
| --- | --- | --- |
| Page and server | `pnpm start` | Make credentials, passes and data requests in the browser. The server hosts the credential data and receives the wallet's share responses. |
| Make | `pnpm make` | The same outputs from the command line. |
| Check | `pnpm check` | Proves each output: signatures, hashes, MMR, labels, recipient, expiry. A bad case must fail for exactly its intended reason. |
| Compat | `pnpm compat` | Reads each output with the library versions and validator files of a Valu Wallet checkout, and reports what that wallet accepts. |
| Respond | `pnpm respond` | Plays the wallet without a phone: makes a share response with the wallet's own code and sends it to the tool. |
| Pins | `pnpm pins` | Reports when a pinned Verus library commit is behind the remote head. |

## How it works with Valu Wallet

The wallet side is the credential redesign in
[Meyse/valu-wallet](https://github.com/Meyse/valu-wallet), branch
`claude/credentials-v1` (`src/redesign/credentials`). Use a build of that branch
with a testnet account that holds a VerusID on VRSCTEST.

**Receive a credential or pass (issuer to wallet)**

1. On the page, put the wallet's VerusID in **Recipient identity**, select a
   template and select **Make credential**.
2. The tool signs the fields as an attestation, hosts the data at
   `<origin>/data/<id>`, and signs a `GenericRequest` that names the recipient,
   the data URL and the data hash.
3. In the wallet, select the scan button on Home and scan the code (or paste or
   open the deeplink).
4. The wallet downloads the data and checks the hash, the MMR, the issuer
   signature, the recipient and the expiry date. A good offer shows **Accept for
   this ID**. A bad one shows the reason and only **Close**.
5. After Accept, the credential is in the Credentials tab.

**Share a credential (verifier to wallet and back)**

1. On the **Data request** tab, select a request and select **Make request**.
2. The tool signs a `GenericRequest` with one `UserDataRequest`, an encryption
   address and a response address (`<origin>/response/<id>`).
3. Scan the code with the wallet. The wallet shows who asks, what they ask, the
   ID that answers and each field that leaves the wallet.
4. After **Send**, the wallet encrypts the credential to the request's address,
   signs the response and sends it to the response address.
5. The tool verifies the signature, decrypts the response and checks the shared
   credential. The page shows the result under the QR code.

The bad cases (expired, wrong recipient, broken signature, wrong hash) and the
stress cases (long names, many fields, no photo) test the wallet's refusals and
layout.

Two commands read wallet source directly. They need `WALLET_DIR`: the path of a
Valu Wallet checkout with its dependencies installed (default `~/dev/valu-wallet`).

- `pnpm compat` runs the wallet's validators (`src/utils/deeplink/validator`) and
  `validateMmr.js` on every output. `main` of Meyse/valu-wallet works.
- `pnpm respond` runs the wallet's share code. It needs the
  `claude/credentials-v1` branch.

Both only read the checkout.

## What you need

- Node 22 (`.nvmrc`) and pnpm through Corepack.
- A running **VRSCTEST** daemon (`verusd -chain=vrsctest`) on the same machine.
  The tool does not start, stop or configure the daemon.
- At least one VerusID in the daemon wallet that the wallet can sign for
  (`verus -chain=vrsctest listidentities` shows `"cansignfor": true`). This ID is
  your issuer and verifier. Signing is free; the tool sends no transaction.
- For data requests: one Sapling address (`zs1…`) in the daemon wallet. The
  wallet encrypts its response to it. The tool does not add one
  (`z_getnewaddress sapling`).
- For `pnpm respond` only: a Rust toolchain, to build `tools/response-encryptor`.

The tool reads the RPC user, password and port from the daemon's own config at
run time. It never prints or stores them. The default path is the macOS one,
`~/Library/Application Support/Komodo/vrsctest/vrsctest.conf`. On another system,
set `VRSCTEST_CONF` to the file (Linux: usually `~/.komodo/vrsctest/vrsctest.conf`).

**Issuers.** The templates name default issuers (`verification@`, `EuroID@`,
`test1@`, `test2@`, `test3@`: short names for IDs of the author's test wallet).
Your daemon wallet does not hold their keys, so select your own ID:

- On the page, **Issuer identity** and **Requesting identity** list the IDs your
  daemon can sign for. When the default is not in the list, the first of your IDs
  is selected.
- On the command line, pass `--issuer <id>` (credentials and passes) and
  `--signer <id>` (data requests). With `make --all`, `--issuer` is used for both.
  An i-address always works; a name must be the full on-chain name.

The wallet shows the on-chain name of the ID that signed.

## Start

```sh
nvm use
corepack pnpm install --frozen-lockfile
corepack pnpm start          # http://127.0.0.1:8790
```

Open `http://127.0.0.1:8790`. Before you make an output for a device, read
"Devices" below: the address the device uses is part of each signed output.

### Commands

| Command | What it does |
| --- | --- |
| `pnpm start` | Server and page. Binds to `127.0.0.1:8790` (`HOST`, `PORT`). |
| `pnpm make --template <id> [--recipient <id>] [--issuer <id>] [--bad <case>] [--set KEY=value]` | Makes one credential or pass without the page. |
| `pnpm make --ask <id> [--signer <id>] [--request-type CREDENTIAL\|ATTESTATION] [--data-type FULL_DATA\|PARTIAL_DATA] [--response post\|redirect\|none]` | Makes one data request. `--response` picks the response address (default `post`). |
| `pnpm make --all [--recipient <id>] [--issuer <id>] [--signer <id>] [--response post\|redirect\|none]` | Every template, every bad case, every request in its three variants. |
| `pnpm respond --id <request id> [--as <id>] [--offer <offer id>] [--tamper signature\|request]` | Plays the wallet without a phone: builds a share response with the wallet's own code and sends it to the request's response address (see "Share responses"). The daemon wallet must hold the answering ID. |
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
| `humanpass` | pass | `verification@` | real human, over 21 (the leaves of Valu's real HumanPass; name `HumanPass`, type `pass/humanpass`) |
| `gym-pass` | pass | `test1@` | club, access tier, valid for |
| `student-pass` | pass | `test2@` | institution, valid for |

The page lets you select any ID of the daemon wallet as issuer and edit every
value. The default recipient is `TestAlice@` (`iQjVunnXvHswZhmNnqT4ucbRmvDkr5hBAg`).
Set it to the VerusID of the test wallet: the wallet refuses a credential that is
issued to another ID.

### Data requests (the other direction)

Signed `GenericRequest` with one `UserDataRequest`, `encryptResponseToAddress` =
the first Sapling address in the daemon wallet, and a response address (see "Share
responses"). When the daemon wallet has no
Sapling address, making a request fails with a clear message (the tool does not
add one).

| Request | Answered by | Search keys | Requested keys (partial variant) |
| --- | --- | --- | --- |
| `prove-21` | `humanpass` | `ATTESTATION_NAME` = `HumanPass` | `IDENTITY_OVER21`, real human (`pass.realhuman`) |
| `first-last-name` | `uk-passport` (any credential with names) | `IDENTITY_FIRSTNAME`, `IDENTITY_LASTNAME` | the same two |
| `whole-driving-licence` | `uk-driving-licence` | `IDENTITY_DRIVINGLICENCE_IDNUMBER` | first name, last name, licence date of birth, licence number |

Every key is a leaf of the credential that answers the request; a unit test and
`pnpm check` prove it for every request and variant. The wallet on `main` matches a
credential on every search entry (an empty value matches any leaf value; a value matches the leaf text).

Each request comes in three variants. The page labels them the same way.

| Variant | Wallet on `main` |
| --- | --- |
| `CREDENTIAL` + `FULL_DATA` (default) | accepts |
| `ATTESTATION` + `FULL_DATA` | accepts (redesigned share sheet) |
| `ATTESTATION` + `PARTIAL_DATA` | accepts: only the requested fields leave the wallet |

`pnpm compat` runs the wallet's own validator files on each request and prints
the verdict. Each manifest records `walletAccepts`.

A search value is UTF-8 text (`prove-21` searches the name `HumanPass`); the wallet validator requires a binary `Buffer` and its matcher (`matchAttestations.js`) compares the bytes with the leaf text.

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

## Age demo site

`/demo/age` (open it in a browser on the machine that runs the tool) is a fictional shop, Kestrel Row, behind an
age check. "Prove it with HumanPass" starts a session: a signed `prove-21` request (`ATTESTATION` +
`PARTIAL_DATA`, search `ATTESTATION_NAME` = `HumanPass`, requested fields over 21 and real human, response
address `POST <PUBLIC_ORIGIN>/response/<session id>`), shown as a QR code, an "Open in wallet" link and a copy button.
The page polls `/api/age/state/<session id>` and unlocks only when the response passes every check of "Share
responses" (partial proof: issuer signature, MMR, shared fields = requested fields), one HumanPass was shared, its
issuer is in the allow-list, and over 21 and real human both say `true`. The page learns nothing else.

- Accepted issuers: `AGE_ISSUERS` (comma separated i-addresses or names). Default: `verification@` (this tool's
  test issuer) and `ValuAttestation@` (Valu's VRSCTEST issuer of the real HumanPass).
- One response per session; a response for another session or a replay fails the request ID and hash checks.
- A real phone: `HOST=0.0.0.0 PUBLIC_ORIGIN=http://<lan-or-tailscale-name>:8790 pnpm start`. View the site on the
  Mac at `http://127.0.0.1:8790/demo/age`; the phone only needs `PUBLIC_ORIGIN` (response address).
- Demo through Tailscale HTTPS: see "Demo through Tailscale HTTPS" below.
- Test without Valu's server: `pnpm make --template humanpass`, then `pnpm respond --id <session id> --offer <offer id>`
  (`--set IDENTITY_OVER21=false` for a refusal).

### Demo through Tailscale HTTPS

A release wallet refuses plain http response addresses. Serve the lab over the tailnet's HTTPS name (tailnet only):

```
/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg --https=8447 http://127.0.0.1:8790
PUBLIC_ORIGIN=https://<mac-name>.<tailnet>.ts.net:8447 pnpm start
```

Open `https://<mac-name>.<tailnet>.ts.net:8447/demo/age`. The server accepts the Host of `PUBLIC_ORIGIN` next to the
loopback names (every other Host is refused). Links, the QR code and the response address use `PUBLIC_ORIGIN`.

## Share responses

Each data request names where the wallet sends its signed answer: `<PUBLIC_ORIGIN>/response/<request id>`.

| Response option (page, `--response`) | In the request | What the wallet does (`shareResponse.js`) |
| --- | --- | --- |
| `post` (default) | one `ResponseURI.TYPE_POST` | POSTs the signed `GenericResponse` bytes (`application/octet-stream`). |
| `redirect` | one `ResponseURI.TYPE_REDIRECT` | Opens the URL with the response as base64url in the query parameter `i9JzVt59mAVHqjc8WAQJx7bEFAQ4ffuhrC` (`GENERIC_RESPONSE_DEEPLINK_VDXF_KEY`). The phone's browser shows a page with the result. |
| `none` | no response URI | Signs the response and sends nothing (the earlier behaviour). |

The server takes `POST /response/<id>` and `GET /response/<id>?…` from any machine (like `/data/`). It refuses an
ID it did not make (404), a request made with `none` (404), a second response to the same request (409: make a new
request to share again), more than 512 kB (413), and bytes that are not a `GenericResponse` (400; nothing is stored,
so the request stays open). Every readable response is stored, also when checks fail.

What the tool checks, in this order:

1. **Signature.** Daemon `verifysignature` of the response hash (`getRawDataSha256`) against the signing identity at
   the signature height, and `verusid-ts-client` `verifyGenericResponse` (signature, and `createdAt` close to the
   signature block time).
2. **Binding.** The wallet copies the request's `requestID` and puts the SHA-256 of the request (raw data, no
   signature) in `requestHash` (`prepareGenericResponseForSigning.js`). Both must equal this request's. They are
   inside the signed bytes. The response must be testnet.
3. **Decryption.** The wallet encrypts the details to the request's `encryptResponseToAddress`
   (`encryptGenericResponseDetails.js`): plaintext `VdxfUniValue[{DataDescriptor: {objectdata: <details>}}]`,
   Sapling encryption with an ephemeral key, sent as one encrypted `DataDescriptor` (`flags 5`, `epk`) with
   `FLAG_DETAILS_ARE_ENCRYPTED`. The address is the daemon wallet's own Sapling address, so daemon `decryptdata`
   opens it with the wallet's key. If the daemon cannot (another address, key not in the wallet), the page says so,
   shows the signer and the checks above, and shows no fields.
4. **Each shared credential** (`DataResponse`): its `requestID` equals the UserDataRequest's, and the same checks
   as `pnpm check` (issuer signature with library and daemon, leaf hashes and MMR root, keys signed, required labels,
   expiry), plus: issued to the identity that signed the response, and it holds the request's search key.

The result goes to `out/<request id>/response.json`: signer, each check as pass, fail or "not checked", and the shared
fields with their values (photos as data URLs). It holds no keys. The page polls it and shows it under the request's
QR code; the redirect page shows the same view.

`pnpm respond` proves this path without a phone. It runs the wallet's own `buildShareResponse`,
`encryptGenericResponseDetails`, `encryptDataDescriptor` and `prepareGenericResponseForSigning` with the wallet's
library versions. Three steps differ from the phone:

- the native `Tools.encryptVerusData` call is replaced by `tools/response-encryptor` (`verus_zfunc::encrypt_data`
  from VerusCoin/librustzcash). Build it once:
  `cargo build --release --manifest-path tools/response-encryptor/Cargo.toml`;
- the daemon signs the response hash (`signdata`) instead of the wallet's offline key signing;
- `fetch` sends it instead of axios or the phone's browser.

`--tamper signature` flips a signature byte; `--tamper request` signs a response that names another request.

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
partial request names at least one requested key. The response address is
exactly one URI of the chosen type with the output's own `/response/<id>` URL
(none for `none`), and the recorded request ID and hash equal the signed
request's. A received response is listed in the notes. `pnpm compat` also
reads the response URIs with the wallet's library and reports where the wallet
sends the response (the wallet's `responseUriOf` when `WALLET_DIR` has the
credential redesign, else the same rule).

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

## Devices

The data URL and the response address inside each output are
`PUBLIC_ORIGIN/data/<id>` and `PUBLIC_ORIGIN/response/<id>`. They are part of the
signed request, so set the origin **before** you make the output. Outputs made
before a change of `PUBLIC_ORIGIN` keep the old address: make them again.

| Device | Start with | Notes |
| --- | --- | --- |
| iOS simulator on the same machine | `pnpm start` | The default origin `http://127.0.0.1:8790` works. |
| Android emulator on the same machine | `PUBLIC_ORIGIN=http://10.0.2.2:8790 pnpm start` | `10.0.2.2` is the host loopback inside the emulator. Or run `adb reverse tcp:8790 tcp:8790` and keep the default origin. |
| Phone on the same network | `HOST=0.0.0.0 PUBLIC_ORIGIN=http://<lan-ip>:8790 pnpm start` | `<lan-ip>` is the address of the machine that runs the tool. |

Always open the page at `http://127.0.0.1:8790` on the machine that runs the
tool. Other machines reach only `GET /data/<id>`, `/response/<id>` and the result
page files.

On the page:

1. Put the wallet's VerusID in **Recipient identity** at the top (name@ or
   i-address). It is used for every credential and pass you make. To give an
   offer to another ID, change the field and select **Make again for the
   recipient above**.
2. Make a credential and scan the QR code. Select the QR code or **Show full
   screen** to show one large code on a white screen (Esc closes it). This reads
   well at arm's length.
3. Make a data request on the **Data request** tab and scan it. The panel under
   the QR code says "Waiting for the response…" and changes to the result when
   the wallet shares. **Share requests** lists earlier requests and their state;
   select one to bring it into focus. `http://127.0.0.1:8790/#ask=<request id>`
   opens one directly.

**Plain http.** The wallet downloads credential data over `http://` only on
testnet. It sends a response POST to an `http://` address only when its build
sets `ALLOW_HTTP_GENERIC_RESPONSE_POSTS` to `true`. In the wallet source
(`env/main.ios.json`, `env/main.android.json`, checked 2026-12-10) it is `false`:
the wallet then refuses with "Response POST URLs must use HTTPS." and sends
nothing. Use a build with the flag set, put an HTTPS tunnel or proxy in front of
the tool and set `PUBLIC_ORIGIN` to it, or use the `redirect` response option,
which works over http (the phone's browser opens the address).

**Who can make the tool sign.** The page and the make/check routes answer only
the local machine. They also refuse a request whose `Host` header is not
`127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>` (stops DNS rebinding),
and an API request whose `Origin` or `Sec-Fetch-Site` header shows another web
page. So a web page open in a browser on the same machine cannot make the tool
sign. Callers without those headers (`curl`, scripts) still work.

## Library pins

`verus-typescript-primitives`, `verusid-ts-client` and `verusd-rpc-ts-client` are
pinned to full commit hashes (the remote heads on 2026-12-10) in `package.json`
and in the `pnpm-workspace.yaml` overrides. Run `pnpm pins` to see if a pin is
behind the remote head.

## Known limits

- The VRSCTEST chain check is cached for the life of the process (one `getinfo` per run). A daemon swapped for another chain while the server runs is not noticed until restart.
