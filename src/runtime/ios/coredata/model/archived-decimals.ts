import type { ArchivedObject, ArchiveReader } from "./archive";
import { decimal, type DecimalValue } from "../../foundation/decimal/value";

const SHORT_BYTES = 2;
const SHORT_BITS = 16n;
/** CFByteOrder: how the archive's writer kept the mantissa. */
const BIG_ENDIAN = 2;

/** A model's decimal default is a class of its own, NSDecimalNumberPlaceholder. */
export const isDecimal = ({ classes }: ArchivedObject): boolean =>
  classes.includes("NSDecimalNumber");

/** The value of an archived NSDecimalNumber; undefined is NaN. */
export function archivedDecimal(
  reader: ArchiveReader,
  { fields }: ArchivedObject,
): DecimalValue | undefined {
  const bytes = reader.value(fields["NS.mantissa"]),
    length = reader.number(fields["NS.length"]) ?? 0,
    negative = reader.flag(fields["NS.negative"]);
  if (!length && negative) return undefined;
  if (!(bytes instanceof Uint8Array) || bytes.length < length * SHORT_BYTES)
    throw new Error("A compiled model holds a damaged decimal number");
  const little = reader.number(fields["NS.mantissa.bo"]) !== BIG_ENDIAN,
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let magnitude = BigInt(0);
  for (let index = length - 1; index >= 0; index--)
    magnitude = (magnitude << SHORT_BITS) | BigInt(view.getUint16(index * SHORT_BYTES, little));
  const exponent = reader.number(fields["NS.exponent"]) ?? 0;
  return decimal(negative ? -magnitude : magnitude, exponent);
}
