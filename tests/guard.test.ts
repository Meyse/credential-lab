import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// A fake daemon that says it is mainnet VRSC. Every RPC path must stop after getinfo.
const seen: string[] = [];
const fake = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c));
  req.on("end", () => { const { method } = JSON.parse(body); seen.push(method); res.end(JSON.stringify({ result: method === "getinfo" ? { chainid: "i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV", name: "VRSC" } : {} })); });
});
await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
const conf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cl-")), "fake.conf");
fs.writeFileSync(conf, `rpcuser=u\nrpcpassword=p\nrpcport=${(fake.address() as any).port}\n`);
process.env.VRSCTEST_CONF = conf;
const { rpc, verusIdClient } = await import("../src/rpc.js");
afterAll(() => { fake.close(); });

describe("chain guard (finding 1)", () => {
  it("refuses every RPC path when the daemon is not VRSCTEST", async () => {
    await expect(rpc("signdata", [{}])).rejects.toThrow(/not VRSCTEST/);
    await expect(rpc("verifysignature", [{}])).rejects.toThrow(/not VRSCTEST/);
    await expect(verusIdClient()).rejects.toThrow(/not VRSCTEST/);
    expect(seen.every((m) => m === "getinfo")).toBe(true);
  });
});
