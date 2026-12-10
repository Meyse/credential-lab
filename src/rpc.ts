import { readRpcSettings, VRSCTEST_SYSTEM_ID, type RpcSettings } from "./config.js";

let settings: RpcSettings | undefined;
const rpcSettings = () => (settings ??= readRpcSettings());

export class RpcError extends Error {}

/** Minimal JSON-RPC client for the local VRSCTEST daemon. Credentials stay in memory only. */
export async function rpc<T = any>(method: string, params: unknown[] = [], timeoutMs = 60_000): Promise<T> {
  const s = rpcSettings();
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

let chainChecked = false;
/** Refuses to run against any chain but VRSCTEST. */
export async function assertTestnet(): Promise<void> {
  if (chainChecked) return;
  const info = await rpc<{ chainid?: string; name?: string; testnet?: boolean }>("getinfo");
  if (info.chainid !== VRSCTEST_SYSTEM_ID) throw new Error(`Daemon is not VRSCTEST (chainid ${info.chainid}). Refusing to run.`);
  chainChecked = true;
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
