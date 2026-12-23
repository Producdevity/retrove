import { Argument } from "../../objc/host";
import { floatBits } from "../../abi/scalars";
import { ArchiveFormatError, isReference } from "./graph";
import { TypeCode, scalarBytes, typeCode, type ScalarValue } from "./objc-types";
import { PropertyListCoding } from "./property-list-coding";
import {
  UNARCHIVER,
  keyedField,
  nextField,
  type Decoder,
  type DecoderStates,
  type UnarchiverHost,
} from "./unarchiver-state";

function scalarNumber(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value === "number" || typeof value === "boolean") return Number(value);
  throw new ArchiveFormatError("Keyed archive value is not a numeric scalar");
}
function scalarValue(value: unknown): ScalarValue {
  if (value === undefined) return 0;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint")
    return value;
  throw new ArchiveFormatError("Keyed archive value is not a numeric scalar");
}
/** A pointer to the bytes archived in a field and their length, valid until the decoder dies. */
async function bytesOf(host: UnarchiverHost, decoder: Decoder, value: unknown) {
  if (value === undefined) return { pointer: 0, length: 0 };
  if (value instanceof Uint8Array) {
    let buffer = decoder.buffers.get(value);
    if (buffer === undefined) {
      buffer = host.retain(host.scalar(value));
      decoder.buffers.set(value, buffer);
    }
    return { pointer: await host.send(buffer, "bytes", []), length: value.length };
  }
  const object = await decoder.graph.decode(value);
  if (!object) return { pointer: 0, length: 0 };
  if (!host.responds(object, "bytes"))
    throw new ArchiveFormatError("Keyed archive value is not data");
  return {
    pointer: await host.send(object, "bytes", []),
    length: await host.send(object, "length", []),
  };
}
function installKeyedScalars(host: UnarchiverHost, state: DecoderStates) {
  const field = (self: number, key: number) => keyedField(host, state(self), key);
  for (const selector of ["decodeIntForKey:", "decodeInt32ForKey:", "decodeIntegerForKey:"])
    host.method(
      UNARCHIVER,
      false,
      selector,
      (self, args) => scalarNumber(field(self, args(Argument.First))) | 0,
    );
  host.method(UNARCHIVER, false, "decodeInt64ForKey:", (self, args) => {
    const value = field(self, args(Argument.First));
    return typeof value === "bigint" ? value : BigInt(Math.trunc(scalarNumber(value)));
  });
  host.method(UNARCHIVER, false, "decodeBoolForKey:", (self, args) =>
    Number(scalarNumber(field(self, args(Argument.First))) !== 0),
  );
  host.method(UNARCHIVER, false, "decodeFloatForKey:", (self, args) =>
    floatBits(scalarNumber(field(self, args(Argument.First)))),
  );
  host.method(UNARCHIVER, false, "decodeDoubleForKey:", (self, args) => {
    const bits = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));
    bits.setFloat64(0, scalarNumber(field(self, args(Argument.First))), true);
    return bits.getBigUint64(0, true);
  });
  host.method(UNARCHIVER, false, PropertyListCoding.Decode, (self, args) => {
    const value = field(self, args(Argument.First));
    return isReference(value) ? state(self).graph.decode(value) : host.scalar(value);
  });
  host.method(UNARCHIVER, false, "decodeBytesForKey:returnedLength:", async (self, args) => {
    const { pointer, length } = await bytesOf(host, state(self), field(self, args(Argument.First)));
    if (args(Argument.Second)) host.write(args(Argument.Second), length);
    return pointer;
  });
}
function installUnkeyedValues(host: UnarchiverHost, state: DecoderStates) {
  for (const selector of ["decodeObject", "decodeDataObject"])
    host.method(UNARCHIVER, false, selector, (self) => {
      const decoder = state(self);
      return decoder.graph.decode(nextField(decoder));
    });
  host.method(UNARCHIVER, false, "decodeBytesWithReturnedLength:", async (self, args) => {
    const decoder = state(self);
    const { pointer, length } = await bytesOf(host, decoder, nextField(decoder));
    if (args(Argument.First)) host.write(args(Argument.First), length);
    return pointer;
  });
  host.method(UNARCHIVER, false, "decodeValueOfObjCType:at:", async (self, args) => {
    const decoder = state(self),
      address = args(Argument.Second),
      code = typeCode(host.cString(args(Argument.First)));
    switch (code) {
      case TypeCode.Object:
        host.write(address, await decoder.graph.decode(nextField(decoder)));
        return;
      case TypeCode.CString: {
        const object = await decoder.graph.decode(nextField(decoder));
        host.write(address, object ? await host.send(object, "UTF8String", []) : 0);
        return;
      }
      default:
        host.writeBytes(address, scalarBytes(code, scalarValue(nextField(decoder))));
    }
  });
}
export function installValues(host: UnarchiverHost, state: DecoderStates) {
  installKeyedScalars(host, state);
  installUnkeyedValues(host, state);
}
