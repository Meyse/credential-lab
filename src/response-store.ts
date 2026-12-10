/** Where received share responses live: out/<request id>/response.json. One response per request. */
import fs from "node:fs";
import path from "node:path";
import { OUT_DIR } from "./config.js";
import { readManifest, type Manifest } from "./make.js";
import { ResponseRefused, verifyResponse, type ResponseDaemon, type ResponseResult } from "./response.js";

/** Largest response accepted (a whole credential with a photo is a few kB). */
export const MAX_RESPONSE_BYTES = 512 * 1024;

const checking = new Set<string>();

export function readStoredResponse(id: string): ResponseResult | null {
  if (!/^[a-z0-9-]+$/.test(id)) return null;
  const file = path.join(OUT_DIR, id, "response.json");
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

/** The share request a response may answer: a known data request that names a response address. */
export function requestForResponse(id: string): Manifest {
  let m: Manifest;
  try { m = readManifest(id); } catch { throw new ResponseRefused(404, "No data request with this ID was made by this tool."); }
  if (m.type !== "ask" || !m.response || m.response === "none") throw new ResponseRefused(404, "This request has no response address.");
  return m;
}

export type ResponseState = { state: "waiting" | "checking" } | ResponseResult;

export function responseState(id: string): ResponseState {
  if (checking.has(id)) return { state: "checking" };
  return readStoredResponse(id) ?? { state: "waiting" };
}

/**
 * Takes one response for request `id`: refuses an unknown ID, a request without a response address, a
 * second response (replay of the same ID), and bytes over the size limit. Unreadable bytes are refused
 * and not stored. Every readable response is verified and stored, also when checks fail.
 */
export async function receiveResponse(id: string, bytes: Buffer, via: "post" | "redirect", daemon: ResponseDaemon): Promise<ResponseResult> {
  const m = requestForResponse(id);
  if (checking.has(id) || readStoredResponse(id)) throw new ResponseRefused(409, "This request already has a response. Make a new request to share again.");
  if (bytes.length > MAX_RESPONSE_BYTES) throw new ResponseRefused(413, "The response is too large.");
  checking.add(id);
  try {
    const result = await verifyResponse(bytes, m, via, daemon);
    fs.writeFileSync(path.join(OUT_DIR, id, "response.json"), JSON.stringify(result, null, 2));
    return result;
  } finally {
    checking.delete(id);
  }
}
