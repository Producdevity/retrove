import { numberValue, type PdfObject } from "../../graphics/pdf/file/objects";
import { floatBits } from "../abi/scalars";
import type { Owner } from "./handles";
import type { PdfMemory } from "./runtime";

/** CGPDFObjectType. */
export const ObjectType = {
  Null: 1,
  Boolean: 2,
  Integer: 3,
  Real: 4,
  Name: 5,
  String: 6,
  Array: 7,
  Dictionary: 8,
  Stream: 9,
} as const;
const TYPES: Readonly<Record<PdfObject["kind"], number>> = {
  null: ObjectType.Null,
  boolean: ObjectType.Boolean,
  integer: ObjectType.Integer,
  real: ObjectType.Real,
  name: ObjectType.Name,
  string: ObjectType.String,
  array: ObjectType.Array,
  dictionary: ObjectType.Dictionary,
  stream: ObjectType.Stream,
  reference: ObjectType.Null,
};
export const typeOf = (object: PdfObject): number => TYPES[object.kind];

/** Stores an object as a value of a CGPDFObjectType; false when it is of another type. */
export function storeValue(
  memory: PdfMemory,
  owner: Owner,
  object: PdfObject,
  type: number,
  address: number,
): boolean {
  const word = (value: number) => {
    if (address) memory.word(address, value);
    return true;
  };
  const number = numberValue(object);
  // Integers may be read as real numbers, but not the other way round.
  if (type === ObjectType.Real) return number !== undefined && word(floatBits(number));
  if (typeOf(object) !== type) return false;
  switch (object.kind) {
    case "null":
      return true;
    case "boolean":
      if (address) memory.write(address, Uint8Array.of(Number(object.value)));
      return true;
    case "integer":
      return word(object.value);
    case "name":
      return word(owner.text(object.value));
    default:
      return word(owner.pointer(object));
  }
}
/** The functions that read one type, by the end of their names. */
export const TYPED_READS: readonly (readonly [string, number])[] = [
  ["Boolean", ObjectType.Boolean],
  ["Integer", ObjectType.Integer],
  ["Number", ObjectType.Real],
  ["Name", ObjectType.Name],
  ["String", ObjectType.String],
  ["Array", ObjectType.Array],
  ["Dictionary", ObjectType.Dictionary],
  ["Stream", ObjectType.Stream],
];
