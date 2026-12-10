import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const VRSCTEST_SYSTEM_ID = "iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq";
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const OUT_DIR = path.join(ROOT, "out");

export const HOST = process.env.HOST?.trim() || "127.0.0.1";
export const PORT = Number(process.env.PORT || 8790);
/** Origin written into the hosted-data URL inside each deeplink. The phone or simulator must reach it. */
export const PUBLIC_ORIGIN = (process.env.PUBLIC_ORIGIN?.trim() || `http://127.0.0.1:${PORT}`).replace(/\/$/, "");

export const DAEMON_CONF = process.env.VRSCTEST_CONF?.trim() ||
  path.join(os.homedir(), "Library", "Application Support", "Komodo", "vrsctest", "vrsctest.conf");

export type RpcSettings = { url: string; user: string; password: string };

/** Reads the RPC settings from the daemon's own config file at run time. Never log the result. */
export function readRpcSettings(file = DAEMON_CONF): RpcSettings {
  const text = fs.readFileSync(file, "utf8");
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([a-z]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) values[match[1]] = match[2];
  }
  if (!values.rpcuser || !values.rpcpassword || !values.rpcport) throw new Error(`RPC settings missing in ${file}`);
  return { url: `http://127.0.0.1:${values.rpcport}`, user: values.rpcuser, password: values.rpcpassword };
}
