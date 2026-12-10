import fs from "node:fs";
import { createRequire } from "node:module";
import { DAEMON_CONF, VRSCTEST_SYSTEM_ID } from "./config.js";

const require = createRequire(import.meta.url);

type RpcSettings = { url: string; user: string; password: string };

export class RpcError extends Error {}

/** Reads the RPC settings from the daemon's own config file. Private: callers get them only through the chain guard. Never log the result. */
function readRpcSettings(file = DAEMON_CONF): RpcSettings {
  const text = fs.readFileSync(file, "utf8");
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([a-z]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) values[match[1]] = match[2];
  }
  if (!values.rpcuser || !values.rpcpassword || !values.rpcport) throw new Error(`RPC settings missing in ${file}`);
  return { url: `http://127.0.0.1:${values.rpcport}`, user: values.rpcuser, password: values.rpcpassword };
}

async function call<T>(s: RpcSettings, method: string, params: unknown[], timeoutMs: number): Promise<T> {
  const res = await fetch(s.url, {
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "Content-Type": "text/plain", Authorization: "Basic " + Buffer.from(`${s.user}:${s.password}`).toString("base64") },
    body: JSON.stringify({ jsonrpc: "1.0", id: "credential-lab", method, params }),
  });
  const body = (await res.json().catch(() => null)) as { result?: T; error?: { message?: string } } | null;
  if (!body) throw new RpcError(`daemon ${method}: HTTP ${res.status}`);
  if (body.error) throw new RpcError(`daemon ${method}: ${body.error.message ?? "error"}`);
  return body.result as T;
}

let guarded: Promise<RpcSettings> | undefined;
/**
 * The chain guard. It is the only way to get the daemon credentials, so every RPC path
 * (rpc(), verusid-ts-client, the wallet's library in compat) goes through it.
 * It refuses any daemon whose chain is not VRSCTEST.
 */
function testnetSettings(): Promise<RpcSettings> {
  guarded ??= (async () => {
    const s = readRpcSettings();
    const info = await call<{ chainid?: string }>(s, "getinfo", [], 10_000);
    if (info?.chainid !== VRSCTEST_SYSTEM_ID) throw new Error(`Daemon is not VRSCTEST (chainid ${info?.chainid}). Refusing to run.`);
    return s;
  })();
  guarded.catch(() => { guarded = undefined; });
  return guarded;
}

/** JSON-RPC call to the local VRSCTEST daemon. Credentials stay in memory only. */
export async function rpc<T = any>(method: string, params: unknown[] = [], timeoutMs = 60_000): Promise<T> {
  return call<T>(await testnetSettings(), method, params, timeoutMs);
}

/** Refuses to run against any chain but VRSCTEST. */
export async function assertTestnet(): Promise<void> {
  await testnetSettings();
}

/** verusid-ts-client bound to the local VRSCTEST daemon (no public API). Pass another copy of the library to bind that one. */
export async function verusIdClient(lib: any = require("verusid-ts-client")): Promise<any> {
  const s = await testnetSettings();
  return new lib.VerusIdInterface(VRSCTEST_SYSTEM_ID, s.url, { auth: { username: s.user, password: s.password } });
}

export type WalletIdentity = { address: string; name: string; fqn: string };

export async function listSigningIdentities(): Promise<WalletIdentity[]> {
  const list = await rpc<any[]>("listidentities", [true, true, false]);
  return list
    .filter((x) => (x.cansignfor ?? x.cansign) === true && (x.status ?? "active") === "active")
    .map((x) => ({ address: x.identity.identityaddress as string, name: x.identity.name as string, fqn: (x.fullyqualifiedname ?? `${x.identity.name}.VRSCTEST@`) as string }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getIdentity(idOrName: string): Promise<any> {
  return rpc("getidentity", [idOrName]);
}
