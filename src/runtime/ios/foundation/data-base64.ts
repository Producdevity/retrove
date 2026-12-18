export const Base64Encoding = {
  Lines64: 1,
  Lines76: 2,
  CarriageReturn: 16,
  LineFeed: 32,
} as const;
export const BASE64_IGNORE_UNKNOWN = 1;
const LINE_64 = 64;
const LINE_76 = 76;
const GROUP = 4;
const VALID = /[^A-Za-z0-9+/]/gu;

export function encodeBase64(bytes: Uint8Array, options: number): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const text = btoa(binary);
  const width =
    options & Base64Encoding.Lines64 ? LINE_64 : options & Base64Encoding.Lines76 ? LINE_76 : 0;
  if (!width) return text;
  const cr = options & Base64Encoding.CarriageReturn,
    lf = options & Base64Encoding.LineFeed;
  const ending = cr || lf ? (cr ? "\r" : "") + (lf ? "\n" : "") : "\r\n";
  return text.match(new RegExp(`.{1,${width}}`, "gu"))?.join(ending) ?? "";
}
/** The decoded bytes, or undefined for input NSData rejects. */
export function decodeBase64(text: string, options: number): Uint8Array | undefined {
  const lenient = Boolean(options & BASE64_IGNORE_UNKNOWN);
  const stripped = text.replace(/=+$/u, "");
  const body = lenient ? stripped.replace(VALID, "") : stripped.replace(/[\r\n]/gu, "");
  if (!lenient && /[^A-Za-z0-9+/]/u.test(body)) return undefined;
  if (body.length % GROUP === 1) return undefined;
  const padded = body + "=".repeat((GROUP - (body.length % GROUP)) % GROUP);
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}
