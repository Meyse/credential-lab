/**
 * Loads plain JS files from the wallet checkout (ES module syntax, no extensions in relative imports)
 * and runs them in Node. Package imports resolve in the wallet's own node_modules, so the wallet's
 * validators see the same library classes the wallet uses. Read-only towards the wallet.
 */
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import ts from "typescript";

export const WALLET = path.resolve(process.env.WALLET_DIR || path.join(os.homedir(), "dev", "valu-wallet"));
export const walletRequire = createRequire(path.join(WALLET, "package.json"));

const cache = new Map<string, any>();

/**
 * Replaces one wallet file with a stand-in before anything loads it (used by `pnpm respond` for the
 * native encrypt call only). Read-only towards the wallet checkout.
 */
export function stubWalletFile(rel: string, exports: any): void {
  cache.set(path.resolve(WALLET, rel.endsWith(".js") ? rel : `${rel}.js`), exports);
}

export function loadWalletFile(rel: string): any {
  const file = path.resolve(WALLET, rel.endsWith(".js") ? rel : `${rel}.js`);
  if (!file.startsWith(WALLET + path.sep)) throw new Error(`not a wallet file: ${rel}`);
  const hit = cache.get(file); if (hit) return hit;
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, allowJs: true } }).outputText;
  const m = new Module(file) as any;
  m.filename = file;
  m.paths = (Module as any)._nodeModulePaths(path.dirname(file));
  const req = createRequire(file);
  m.require = (id: string) => (id.startsWith(".") ? loadWalletFile(path.relative(WALLET, path.resolve(path.dirname(file), id))) : req(id));
  cache.set(file, m.exports);
  m._compile(js, file);
  cache.set(file, m.exports);
  return m.exports;
}
