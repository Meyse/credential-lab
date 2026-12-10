import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ASKS } from "./asks.js";
import { checkManifest } from "./check.js";
import { HOST, PORT, PUBLIC_ORIGIN, ROOT, OUT_DIR } from "./config.js";
import { keyId } from "./keys.js";
import { BAD_CASES, EXPECTED, makeAsk, makeOffer, readHostedHex, readManifest } from "./make.js";
import { assertTestnet, listSigningIdentities } from "./rpc.js";
import { DEFAULT_RECIPIENT, TEMPLATES } from "./templates.js";

const page = () => fs.readFileSync(path.join(ROOT, "public", "index.html"));
const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
};
const readBody = (req: http.IncomingMessage) => new Promise<any>((resolve, reject) => {
  let s = ""; req.on("data", (c) => { s += c; if (s.length > 100_000) req.destroy(); });
  req.on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } }); req.on("error", reject);
});

/**
 * Management routes (page, make, check) answer only this machine, and only the tool's own page or a
 * non-browser caller. Another web page open in a browser on this Mac can reach 127.0.0.1 too, so the
 * socket address alone is not enough: the Host header must name the loopback (stops DNS rebinding),
 * and an Origin or Sec-Fetch-Site header, when a browser sends one, must be this page's own origin.
 * Returns the reason to refuse, or null.
 */
export function refuseCaller(req: http.IncomingMessage, api: boolean): string | null {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) return "local only";
  const port = req.socket.localPort;
  const names = ["127.0.0.1", "localhost", "[::1]"];
  const hosts = names.flatMap((n) => (port === 80 ? [n, `${n}:80`] : [`${n}:${port}`]));
  if (!hosts.includes(req.headers.host ?? "")) return "foreign Host header";
  if (!api) return null;
  const origin = req.headers.origin;
  if (origin !== undefined && !hosts.some((h) => origin === `http://${h}`)) return "cross-origin request";
  const site = req.headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") return "cross-site request";
  return null;
}

export async function handler(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  try {
    const url = new URL(req.url ?? "/", "http://x");
    // Hosted credential data: the only route a phone or emulator needs.
    const data = /^\/data\/([a-z0-9-]+)$/.exec(url.pathname);
    if (req.method === "GET" && data) {
      const hex = readHostedHex(data[1]);
      if (!hex) return json(res, 404, { error: "not found" });
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      return void res.end(hex);
    }
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    const refused = refuseCaller(req, url.pathname.startsWith("/api/") || req.method !== "GET");
    if (refused) return json(res, 403, { error: refused });
    if (req.method === "GET" && url.pathname === "/") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return void res.end(page()); }
    const qr = /^\/out\/([a-z0-9-]+)\/qr\.png$/.exec(url.pathname);
    if (req.method === "GET" && qr) {
      const file = path.join(OUT_DIR, qr[1], "qr.png");
      if (!fs.existsSync(file)) return json(res, 404, { error: "not found" });
      res.writeHead(200, { "Content-Type": "image/png" }); return void res.end(fs.readFileSync(file));
    }
    if (req.method === "GET" && url.pathname === "/api/options") {
      await assertTestnet();
      return json(res, 200, {
        publicOrigin: PUBLIC_ORIGIN, defaultRecipient: DEFAULT_RECIPIENT, badCases: BAD_CASES.map((b) => ({ id: b, expected: EXPECTED[b] })),
        identities: await listSigningIdentities(),
        templates: TEMPLATES.map((t) => ({ ...t, fields: t.fields.map((f) => ({ ...f, key: keyId(f.ref) })) })),
        asks: ASKS,
      });
    }
    if (req.method === "POST" && url.pathname === "/api/offer") return json(res, 200, await makeOffer(await readBody(req)));
    if (req.method === "POST" && url.pathname === "/api/ask") return json(res, 200, await makeAsk(await readBody(req)));
    if (req.method === "POST" && url.pathname === "/api/check") { const b = await readBody(req); return json(res, 200, await checkManifest(readManifest(String(b.id)))); }
    return json(res, 404, { error: "not found" });
  } catch (e) {
    return json(res, 400, { error: (e as Error).message });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  http.createServer(handler).listen(PORT, HOST, () => {
    console.log(`credential-lab on http://${HOST === "0.0.0.0" ? "127.0.0.1" : HOST}:${PORT}  (hosted data URLs use ${PUBLIC_ORIGIN})`);
  });
}
