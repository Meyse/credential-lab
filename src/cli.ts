import { parseArgs } from "node:util";
import { ASK_VARIANTS, ASKS } from "./asks.js";
import { checkDerivedKeys, checkManifest } from "./check.js";
import { BAD_CASES, listManifests, makeAsk, makeOffer, parseBadCase, readManifest, type Manifest } from "./make.js";
import { parseResponseMode } from "./request.js";
import { assertTestnet } from "./rpc.js";
import { DEFAULT_RECIPIENT, TEMPLATES } from "./templates.js";

const usage = `Usage:
  pnpm make --template <id> [--recipient <id>] [--issuer <id>] [--bad <case>] [--set KEY=value ...]
  pnpm make --ask <id> [--signer <id>] [--request-type CREDENTIAL|ATTESTATION] [--data-type FULL_DATA|PARTIAL_DATA] [--response post|redirect|none]
  pnpm make --all [--recipient <id>] [--issuer <id>] [--signer <id>] [--response post|redirect|none]
                                         every template (good) + every bad case + every request variant;
                                         --issuer signs every credential and, without --signer, every request
  pnpm check [--id <output id> ...]      check outputs (default: all in out/)
Templates: ${TEMPLATES.map((t) => t.id).join(", ")}
Requests:  ${ASKS.map((a) => a.id).join(", ")}
Bad cases: ${BAD_CASES.join(", ")}`;

async function make(v: Record<string, any>) {
  const recipient = v.recipient ?? DEFAULT_RECIPIENT;
  if (v.response !== undefined) parseResponseMode(v.response);
  const out: any[] = [];
  if (v.all) {
    for (const t of TEMPLATES) out.push(await makeOffer({ template: t.id, issuer: v.issuer, recipient }));
    for (const bad of BAD_CASES.filter((b) => b !== "none")) out.push(await makeOffer({ template: bad === "no-photo" || bad === "long-names" ? "uk-passport" : "uk-driving-licence", issuer: v.issuer, recipient, badCase: bad }));
    for (const a of ASKS) for (const variant of ASK_VARIANTS) out.push(await makeAsk({ template: a.id, signer: v.signer ?? v.issuer, ...variant, response: v.response }));
  } else if (v.ask) {
    out.push(await makeAsk({ template: v.ask, signer: v.signer, requestType: v["request-type"], dataType: v["data-type"], response: v.response }));
  } else if (v.template) {
    const values = Object.fromEntries((v.set ?? []).map((s: string) => s.split(/=(.*)/s).slice(0, 2)));
    out.push(await makeOffer({ template: v.template, issuer: v.issuer, recipient, badCase: parseBadCase(v.bad ?? "none"), values }));
  } else { console.log(usage); return; }
  for (const m of out) console.log(`${m.id}${m.walletAccepts === undefined ? "" : m.walletAccepts ? "  (today's wallet accepts)" : "  (today's wallet refuses)"}\n  qr: ${m.qrFile}\n  deeplink (${m.deeplinkChars} chars): ${m.deeplink.slice(0, 72)}…${m.dataUrl ? `\n  data: ${m.dataUrl}` : ""}${m.type === "ask" ? `\n  response: ${m.response}${m.responseUrl ? ` to ${m.responseUrl}` : " (the wallet signs and sends nothing)"}` : ""}`);
}

async function check(v: Record<string, any>) {
  await assertTestnet();
  const keyProblems = await checkDerivedKeys();
  console.log(keyProblems.length ? `DERIVED KEYS MISMATCH:\n  ${keyProblems.join("\n  ")}` : "derived keys: all match daemon getvdxfid");
  const all: Manifest[] = v.id?.length ? v.id.map(readManifest) : listManifests();
  // Outputs of a request template that this tool no longer has (prove-18) cannot be checked: say so and skip them.
  const retired = all.filter((m) => m.type === "ask" && !ASKS.some((a) => a.id === m.template));
  if (retired.length) console.log(`skipped ${retired.length} output(s) of a request template that no longer exists: ${[...new Set(retired.map((m) => m.template))].join(", ")}`);
  const manifests = all.filter((m) => !retired.includes(m));
  let wrong = keyProblems.length;
  for (const m of manifests) {
    const r = await checkManifest(m);
    if (!r.asExpected) wrong++;
    const want = r.expected.pass ? "pass" : `fail(${r.expected.reason})`;
    console.log(`${r.asExpected ? "OK " : "BAD"} ${r.id}  result=${r.pass ? "pass" : `fail(${r.reasons.join(",")})`}  expected=${want}`);
    for (const n of r.notes) console.log(`      ${n}`);
  }
  console.log(`${manifests.length} outputs checked, ${wrong} not as expected`);
  if (wrong) process.exitCode = 1;
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  template: { type: "string" }, ask: { type: "string" }, all: { type: "boolean" }, recipient: { type: "string" }, issuer: { type: "string" },
  signer: { type: "string" }, bad: { type: "string" }, set: { type: "string", multiple: true }, "data-type": { type: "string" }, "request-type": { type: "string" }, response: { type: "string" }, id: { type: "string", multiple: true },
} });
const cmd = positionals[0];
(cmd === "make" ? make(values) : cmd === "check" ? check(values) : Promise.resolve(console.log(usage)))
  .catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
