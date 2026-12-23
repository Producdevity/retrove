import {
  DECIMAL_WORDS,
  decimalFields,
  decimalFieldWords,
  MANTISSA_BYTES,
  MAXIMUM_LENGTH,
} from "../decimal/struct";
import { isExponent } from "../decimal/value";
import { ArchiveFormatError } from "./graph";
import type { ObjectCoding } from "./object-coding";

const Key = {
  Exponent: "NS.exponent",
  Length: "NS.length",
  Negative: "NS.negative",
  Compact: "NS.compact",
  Order: "NS.mantissa.bo",
  Mantissa: "NS.mantissa",
} as const;
/** NXByteOrder. */
const ByteOrder = { Little: 1, Big: 2 } as const;
const SHORT_BYTES = 2;

/** The mantissa with the two bytes of each short exchanged. */
function swapped(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.slice().buffer);
  for (let at = 0; at < view.byteLength; at += SHORT_BYTES)
    view.setUint16(at, view.getUint16(at), true);
  return new Uint8Array(view.buffer);
}
/** NSDecimalNumber is archived as the fields of its NSDecimal. */
export const decimalCoding: ObjectCoding = {
  async encode(self, writer) {
    const words = await writer.host.structure(self, "decimalValue", [], DECIMAL_WORDS);
    const fields = decimalFields(words);
    await writer.integer(Key.Exponent, fields.exponent);
    await writer.integer(Key.Length, fields.length);
    await writer.words("flag", Key.Negative, [Number(fields.negative)]);
    await writer.words("flag", Key.Compact, [Number(fields.compact)]);
    await writer.integer(Key.Order, ByteOrder.Little);
    await writer.bytes(Key.Mantissa, fields.mantissa);
  },
  async decode(self, reader) {
    const exponent = await reader.requiredInteger(Key.Exponent),
      length = await reader.requiredInteger(Key.Length),
      order = await reader.requiredInteger(Key.Order);
    if (!isExponent(exponent) || length < 0 || length > MAXIMUM_LENGTH)
      throw new ArchiveFormatError(`Invalid archived decimal of length ${length}e${exponent}`);
    if (order !== ByteOrder.Little && order !== ByteOrder.Big)
      throw new ArchiveFormatError(`Archived decimal has the unknown byte order ${order}`);
    const mantissa = await reader.bytes(Key.Mantissa, MANTISSA_BYTES);
    const words = decimalFieldWords({
      exponent,
      length,
      negative: await reader.requiredFlag(Key.Negative),
      compact: await reader.requiredFlag(Key.Compact),
      mantissa: order === ByteOrder.Big ? swapped(mantissa) : mantissa,
    });
    return Number(await reader.host.send(self, "initWithDecimal:", words));
  },
};
