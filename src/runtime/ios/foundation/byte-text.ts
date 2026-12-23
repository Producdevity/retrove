const HEX = 16;
const HEX_BYTE = 2;
const GROUP_BYTES = 4;

/** Bytes in groups of four, as NSData and NSValue show them. */
export function byteText(bytes: Uint8Array): string {
  const digits = [...bytes].map((byte) => byte.toString(HEX).padStart(HEX_BYTE, "0"));
  const groups: string[] = [];
  for (let at = 0; at < digits.length; at += GROUP_BYTES)
    groups.push(digits.slice(at, at + GROUP_BYTES).join(""));
  return `<${groups.join(" ")}>`;
}
