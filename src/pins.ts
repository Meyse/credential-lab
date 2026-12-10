/** Reports when a pinned Verus library commit is behind the remote head. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./config.js";

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
let behind = 0;
for (const name of ["verus-typescript-primitives", "verusid-ts-client", "verusd-rpc-ts-client"]) {
  const pin = /#([0-9a-f]{40})$/.exec(pkg.dependencies[name])?.[1];
  const head = execFileSync("git", ["ls-remote", `https://github.com/VerusCoin/${name}.git`, "HEAD"], { encoding: "utf8", timeout: 30_000 }).split("\t")[0];
  const ok = pin === head;
  if (!ok) behind++;
  console.log(`${ok ? "current" : "BEHIND "} ${name}  pin ${pin?.slice(0, 8)}  head ${head.slice(0, 8)}`);
}
if (behind) { console.log(`${behind} pin(s) behind. Update package.json and pnpm-workspace.yaml overrides, then pnpm install.`); process.exitCode = 1; }
