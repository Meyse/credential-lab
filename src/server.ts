import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ageSessionOutcome, startAgeSession } from "./age-demo.js";
import { ASKS } from "./asks.js";
import { checkManifest } from "./check.js";
import { HOST, PORT, PUBLIC_ORIGIN, ROOT, OUT_DIR } from "./config.js";
import { keyId } from "./keys.js";
import { GENERIC_RESPONSE_DEEPLINK_VDXF_KEY } from "verus-typescript-primitives";
import { BAD_CASES, EXPECTED, listManifests, makeAsk, makeOffer, readHostedHex, readManifest } from "./make.js";
import { ResponseRefused } from "./response.js";
import { liveDaemon } from "./response-live.js";
import { MAX_RESPONSE_BYTES, receiveResponse, responseState, type ResponseState } from "./response-store.js";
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

/** Reads a raw body up to `limit` bytes; a larger body is refused (413) without reading the rest. */
const readRaw = (req: http.IncomingMessage, limit: number) => new Promise<Buffer>((resolve, reject) => {
  const parts: Buffer[] = []; let size = 0;
  req.on("data", (c: Buffer) => { size += c.length; if (size > limit) { reject(new ResponseRefused(413, "The response is too large.")); req.destroy(); } else parts.push(c); });
  req.on("end", () => resolve(Buffer.concat(parts))); req.on("error", reject);
});

/** The redirect landing page: says what arrived and shows the result with the page's own renderer (public/result.js). */
function landingPage(id: string, state: ResponseState | null, error?: string): string {
  const data = JSON.stringify({ id, state, error: error ?? null }).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Response received</title><link rel="stylesheet" href="/result.css"></head>
<body><main class="landing"><h1 id="headline">Response</h1><div id="result"></div></main>
<script type="application/json" id="data">${data}</script><script src="/result.js"></script>
<script>renderLanding(JSON.parse(document.getElementById("data").textContent));</script></body></html>`;
}

const publicFile = (name: string, type: string) => (res: http.ServerResponse) => {
  res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(fs.readFileSync(path.join(ROOT, "public", name)));
};
const PUBLIC_FILES: Record<string, (res: http.ServerResponse) => void> = {
  "/result.js": publicFile("result.js", "text/javascript; charset=utf-8"),
  "/result.css": publicFile("result.css", "text/css; charset=utf-8"),
  "/demo/age.css": publicFile("age.css", "text/css; charset=utf-8"),
  "/demo/age.js": publicFile("age.js", "text/javascript; charset=utf-8"),
};

/**
 * Management routes (page, make, check) answer only this machine, and only the tool's own page or a
 * non-browser caller. Another web page open in a browser on this Mac can reach 127.0.0.1 too, so the
 * socket address alone is not enough: the Host header must name the loopback (stops DNS rebinding),
 * and an Origin or Sec-Fetch-Site header, when a browser sends one, must be this page's own origin.
 * Returns the reason to refuse, or null.
 */
export function refuseCaller(req: http.IncomingMessage, api: boolean, publicOrigin: string = PUBLIC_ORIGIN): string | null {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) return "local only";
  const port = req.socket.localPort;
  const names = ["127.0.0.1", "localhost", "[::1]"];
  const hosts = names.flatMap((n) => (port === 80 ? [n, `${n}:80`] : [`${n}:${port}`]));
  // Behind a reverse proxy (tailscale serve) the socket is loopback but Host is the host of PUBLIC_ORIGIN.
  let publicHost: string | null = null;
  try { publicHost = new URL(publicOrigin).host; } catch { /* not a URL: only loopback passes */ }
  const own = [...hosts.map((h) => `http://${h}`), ...(publicHost ? [new URL(publicOrigin).origin] : [])];
  if (!hosts.includes(req.headers.host ?? "") && !(publicHost && req.headers.host === publicHost)) return "foreign Host header";
  if (!api) return null;
  const origin = req.headers.origin;
  if (origin !== undefined && !own.includes(origin)) return "cross-origin request";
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
    // Share responses from the phone: POST of the response bytes, or the redirect form (GET with the response in the URL).
    const resp = /^\/response\/([a-z0-9-]+)$/.exec(url.pathname);
    if (resp && req.method === "POST") {
      try {
        const result = await receiveResponse(resp[1], await readRaw(req, MAX_RESPONSE_BYTES), "post", liveDaemon);
        return json(res, 200, { received: true, allPass: result.allPass });
      } catch (e) { return json(res, e instanceof ResponseRefused ? e.status : 400, { error: (e as Error).message }); }
    }
    if (resp && req.method === "GET") {
      res.setHeader("X-Frame-Options", "DENY");
      const html = (status: number, body: string) => { res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); res.end(body); };
      const param = url.searchParams.get(GENERIC_RESPONSE_DEEPLINK_VDXF_KEY.vdxfid);
      if (param === null) return html(200, landingPage(resp[1], responseState(resp[1])));
      try {
        const bytes = Buffer.from(param, "base64url");
        return html(200, landingPage(resp[1], await receiveResponse(resp[1], bytes, "redirect", liveDaemon)));
      } catch (e) {
        const status = e instanceof ResponseRefused ? e.status : 400;
        return html(status, landingPage(resp[1], status === 409 ? responseState(resp[1]) : null, (e as Error).message));
      }
    }
    if (req.method === "GET" && PUBLIC_FILES[url.pathname]) return PUBLIC_FILES[url.pathname](res);
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    const refused = refuseCaller(req, url.pathname.startsWith("/api/") || req.method !== "GET");
    if (refused) return json(res, 403, { error: refused });
    if (req.method === "GET" && url.pathname === "/") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return void res.end(page()); }
    if (req.method === "GET" && url.pathname === "/demo/age") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); return void res.end(fs.readFileSync(path.join(ROOT, "public", "age.html"))); }
    if (req.method === "POST" && url.pathname === "/api/age/session") return json(res, 200, await startAgeSession());
    const ageState = /^\/api\/age\/state\/([a-z0-9-]+)$/.exec(url.pathname);
    if (req.method === "GET" && ageState) return json(res, 200, await ageSessionOutcome(ageState[1]));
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
    const state = /^\/api\/response\/([a-z0-9-]+)$/.exec(url.pathname);
    if (req.method === "GET" && state) return json(res, 200, responseState(state[1]));
    if (req.method === "GET" && url.pathname === "/api/asks") {
      const asks = listManifests().filter((m) => m.type === "ask").reverse().slice(0, 30)
        .map((m) => ({ ...m, responseState: m.response && m.response !== "none" ? responseState(m.id).state : null }));
      return json(res, 200, asks);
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
  // A redirect response travels in the URL: allow larger request heads than Node's 16 kB default.
  http.createServer({ maxHeaderSize: 256 * 1024 }, handler).listen(PORT, HOST, () => {
    console.log(`credential-lab on http://${HOST === "0.0.0.0" ? "127.0.0.1" : HOST}:${PORT}  (QR codes, data and response addresses use ${PUBLIC_ORIGIN})`);
  });
}
