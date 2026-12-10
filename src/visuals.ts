/**
 * PROVISIONAL card visuals. No agreed format exists yet. Everything about how a
 * card looks (colour, issuer logo, photo) lives in this one module.
 * Each visual travels as an ordinary signed MMR leaf:
 *  - colour: `visual.cardcolour`, text/plain, "#RRGGBB"
 *  - logo:   `visual.issuerlogo`, text/plain, short monogram text (no remote images)
 *  - photo:  the template's photo key, image/png, sent through signdata `serializedbase64`
 */
import zlib from "node:zlib";

export type Visuals = { colour: string; logo: string; photo: boolean };

export const DEFAULT_VISUALS: Record<string, Visuals> = {
  "uk-driving-licence": { colour: "#E9A0B6", logo: "DL", photo: true },
  "uk-passport": { colour: "#7A1F3D", logo: "UK", photo: true },
  "nl-passport": { colour: "#5B1A2A", logo: "NL", photo: true },
  "gym-membership": { colour: "#1F7A5C", logo: "GM", photo: true },
  "student-card": { colour: "#2A4E9B", logo: "ST", photo: true },
  "rail-card": { colour: "#C8462B", logo: "RC", photo: false },
  "humanpass": { colour: "#202124", logo: "HP", photo: false },
  "gym-pass": { colour: "#1F7A5C", logo: "GP", photo: false },
  "student-pass": { colour: "#2A4E9B", logo: "SP", photo: false },
};

/** A small, clearly synthetic placeholder portrait (grey head and shoulders), 48x60 PNG. */
export function placeholderPhotoPng(): Buffer {
  const w = 48, h = 60;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const head = (x - 24) ** 2 + (y - 22) ** 2 < 110;
      const body = y > 40 && (x - 24) ** 2 / 400 + (y - 62) ** 2 / 500 < 1;
      const v = head || body ? 120 : 214;
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = v; raw[o + 1] = v; raw[o + 2] = v + 8;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
