import http from "node:http";
import net from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { handler, refuseCaller } from "../src/server.js";

const server = http.createServer(handler);
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as any).port;
afterAll(() => { server.close(); });

const post = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${port}/api/offer`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ template: "humanpass", recipient: "x" }) });
const raw = (line: string) => new Promise<string>((resolve) => {
  const s = net.connect(port, "127.0.0.1", () => s.write(`${line}\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`));
  let out = ""; s.on("data", (c) => (out += c)); s.on("end", () => resolve(out)); s.on("error", () => resolve(out));
});

describe("server guards", () => {
  it("refuses a signing request from another web page (finding 2)", async () => {
    expect((await post({ Origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
  });
  it("refuses a request with a foreign Host header (DNS rebinding)", async () => {
    const r = await raw("GET /api/options HTTP/1.1\r\nHost: evil.example");
    expect(r).toMatch(/^HTTP\/1.1 403/);
  });
  it("forbids framing the management page", async () => {
    const r = await fetch(`http://127.0.0.1:${port}/`);
    expect(r.headers.get("x-frame-options")).toBe("DENY");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });
  it("on port 80 the loopback Host has no port suffix", () => {
    const fake = (host: string, p: number) => ({ socket: { remoteAddress: "127.0.0.1", localPort: p }, headers: { host } }) as any;
    expect(refuseCaller(fake("127.0.0.1", 80), false)).toBeNull();
    expect(refuseCaller(fake("localhost:80", 80), false)).toBeNull();
    expect(refuseCaller(fake("127.0.0.1", 8790), false)).toBe("foreign Host header");
    expect(refuseCaller(fake("127.0.0.1:8790", 8790), false)).toBeNull();
  });
  it("accepts the host of PUBLIC_ORIGIN (tailscale serve proxy) and still refuses a foreign Host", () => {
    const pub = "https://lab.example.ts.net:8447";
    const fake = (host: string, extra: object = {}) => ({ socket: { remoteAddress: "127.0.0.1", localPort: 8790 }, headers: { host, ...extra } }) as any;
    expect(refuseCaller(fake("lab.example.ts.net:8447"), false, pub)).toBeNull();
    expect(refuseCaller(fake("lab.example.ts.net:8447", { origin: pub }), true, pub)).toBeNull();
    expect(refuseCaller(fake("evil.example"), false, pub)).toBe("foreign Host header");
    expect(refuseCaller(fake("lab.example.ts.net"), false, pub)).toBe("foreign Host header");
    expect(refuseCaller(fake("lab.example.ts.net:8447", { origin: "https://evil.example" }), true, pub)).toBe("cross-origin request");
    expect(refuseCaller(fake("lab.example.ts.net:8447"), false)).toBe("foreign Host header");
  });
  it("answers a malformed request target with 400 and keeps running (finding 4)", async () => {
    expect(await raw("GET // HTTP/1.1")).toMatch(/^HTTP\/1.1 400/);
    expect((await fetch(`http://127.0.0.1:${port}/nope`)).status).toBe(404);
  });
});
