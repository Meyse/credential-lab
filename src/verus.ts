import { createRequire } from "node:module";
import { readRpcSettings, VRSCTEST_SYSTEM_ID } from "./config.js";

const require = createRequire(import.meta.url);

/** verusid-ts-client bound to the local VRSCTEST daemon RPC (no public API). */
export function verusId(): any {
  const { VerusIdInterface } = require("verusid-ts-client");
  const s = readRpcSettings();
  return new VerusIdInterface(VRSCTEST_SYSTEM_ID, s.url, { auth: { username: s.user, password: s.password } });
}
