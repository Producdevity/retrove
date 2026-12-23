import { CharacterSet, UNICODE_CHARACTER_LIMIT } from "../character-set";
import type { CharacterSets } from "../character-set-host";
import { ArchiveFormatError } from "./graph";
import {
  installObjectCoding,
  type CodingHost,
  type ObjectReader,
  type ObjectWriter,
} from "./object-coding";

/** Every key, and the one of the same meaning that some coders use in its place. */
const Key = {
  Builtin: "NSBuiltinID",
  OtherBuiltin: "NSBuiltinID2",
  Inverted: "NSIsInverted",
  OtherInverted: "NSIsInverted2",
  Range: "NSRange",
  Text: "NSString",
  TextObject: "NSStringObject",
  Bitmap: "NSBitmap",
  BitmapObject: "NSBitmapObject",
} as const;

async function archivedSet(reader: ObjectReader): Promise<CharacterSet> {
  const builtin = (await reader.integer(Key.Builtin)) || (await reader.integer(Key.OtherBuiltin));
  if (builtin) {
    const set = CharacterSet.predefined(builtin);
    if (set) return set;
    throw new ArchiveFormatError(`Archived character set has the unknown identifier ${builtin}`);
  }
  if (await reader.has(Key.Range)) {
    const [length = 0, location = 0] = await reader.words("long", Key.Range);
    if (location + length <= UNICODE_CHARACTER_LIMIT) return CharacterSet.range(location, length);
    throw new ArchiveFormatError(`Archived character range {${location}, ${length}} is too long`);
  }
  const text = await reader.propertyList(Key.Text, Key.TextObject);
  if (typeof text === "string") return CharacterSet.characters(text);
  const bitmap = await reader.propertyList(Key.Bitmap, Key.BitmapObject);
  if (bitmap instanceof Uint8Array) return CharacterSet.fromBitmap(bitmap);
  throw new ArchiveFormatError("Archived character set has no characters");
}
async function writeSet(set: CharacterSet, writer: ObjectWriter): Promise<void> {
  const { origin } = set;
  if (typeof origin === "number") return writer.integer(Key.Builtin, origin);
  if (typeof origin === "string") return writer.propertyList(Key.Text, Key.TextObject, origin);
  await writer.propertyList(Key.Bitmap, Key.BitmapObject, set.bitmapRepresentation());
}

/** A character set is archived as what it was made of, or else as its bitmap. */
export function installCharacterSetCoding(host: CodingHost, sets: CharacterSets): void {
  installObjectCoding(host, "NSCharacterSet", {
    encode: (self, writer) => writeSet(sets.get(self), writer),
    async decode(self, reader) {
      const set = await archivedSet(reader);
      const inverted =
        (await reader.integer(Key.Inverted)) || (await reader.integer(Key.OtherInverted));
      sets.assign(self, inverted ? set.inverted() : set);
      return self;
    },
  });
}
