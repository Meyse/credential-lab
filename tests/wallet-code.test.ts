import { describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";

describe("wallet path", () => {
  it("a trailing slash on WALLET_DIR does not make the wallet's own files fail the prefix check", async () => {
    vi.resetModules();
    process.env.WALLET_DIR = path.join(os.homedir(), "dev", "valu-wallet") + "/";
    const w = await import("../src/wallet-code.js");
    expect(w.WALLET.endsWith("/")).toBe(false);
    expect(() => w.loadWalletFile("src/utils/attestations/validateMmr")).not.toThrow(/not a wallet file/);
    delete process.env.WALLET_DIR;
  });
});
