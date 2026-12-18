import { floatBits, WORD_BYTES } from "../../ios/abi/scalars";
import { FIXED_SCALE, type FixedHost } from "./host";

/** How a glGet variant returns numbers: floats, 16.16 fixed, integers or one-byte booleans. */
export type ValueKind = "float" | "fixed" | "integer" | "boolean";

export function encodeValues(input: Iterable<number>, kind: ValueKind): Uint8Array {
  const values = Array.from(input);
  const width = kind === "boolean" ? 1 : WORD_BYTES,
    bytes = new Uint8Array(values.length * width),
    view = new DataView(bytes.buffer);
  for (const [index, item] of values.entries()) {
    if (kind === "boolean") view.setUint8(index, Number(item !== 0));
    else
      view.setUint32(
        index * WORD_BYTES,
        kind === "float"
          ? floatBits(item)
          : kind === "fixed"
            ? Math.round(item * FIXED_SCALE)
            : Math.round(item),
        true,
      );
  }
  return bytes;
}

/** Reads `count` guest words starting at `pointer`. */
export function readWords(
  host: Pick<FixedHost, "read">,
  pointer: number,
  count: number,
): (index: number) => number {
  const bytes = host.read(pointer, count * WORD_BYTES),
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return (index) => view.getUint32(index * WORD_BYTES, true);
}
