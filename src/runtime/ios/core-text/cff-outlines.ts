import type { Segment } from "../../graphics/core-graphics/paths";
import { CharstringRunner } from "./cff-program";
import { TableReader } from "./reader";

const HEADER_SIZE = 2;
const COUNT_BYTES = 2;
const Key = { Subroutines: 19, CharStrings: 17, Private: 18, Escape: 12 } as const;
/** The two-byte keys of fonts made of several, as 12 followed by this. */
const EscapedKey = { FontDicts: 36, FontSelect: 37 } as const;
const ESCAPED = 0x0c00;
const Operand = {
  Short: 28,
  Long: 29,
  Real: 30,
  One: 32,
  Positive: 247,
  Negative: 251,
  Bias: 139,
  Two: 108,
} as const;
const BYTE = 256;
const NIBBLE = 0xf;
const NIBBLE_BITS = 4;
const REAL_CHARACTERS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "e", "e-", "", "-"];
const RangeFormat = { Count: 1, First: 3, Bytes: 3 } as const;

interface Index {
  readonly items: readonly Uint8Array[];
  readonly end: number;
}
/** One of the lists of byte strings a CFF table is made of. */
function readIndex(cff: TableReader, at: number): Index {
  const count = cff.u16(at);
  if (!count) return { items: [], end: at + COUNT_BYTES };
  const size = cff.u8(at + COUNT_BYTES),
    offsets = at + COUNT_BYTES + 1,
    data = offsets + (count + 1) * size - 1;
  const offset = (index: number) => {
    let value = 0;
    for (let byte = 0; byte < size; byte++)
      value = value * BYTE + cff.u8(offsets + index * size + byte);
    return data + value;
  };
  return {
    items: Array.from({ length: count }, (_, index) =>
      cff.bytes(offset(index), offset(index + 1) - offset(index)),
    ),
    end: offset(count),
  };
}
type Dictionary = ReadonlyMap<number, readonly number[]>;
function readDictionary(bytes: Uint8Array): Dictionary {
  const found = new Map<number, number[]>(),
    data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let operands: number[] = [],
    at = 0;
  while (at < bytes.length) {
    const byte = data.getUint8(at++);
    if (byte < Operand.Short) {
      const key = byte === Key.Escape ? ESCAPED + data.getUint8(at++) : byte;
      found.set(key, operands);
      operands = [];
    } else if (byte === Operand.Short) {
      operands.push(data.getInt16(at));
      at += Int16Array.BYTES_PER_ELEMENT;
    } else if (byte === Operand.Long) {
      operands.push(data.getInt32(at));
      at += Int32Array.BYTES_PER_ELEMENT;
    } else if (byte === Operand.Real) {
      let text = "",
        ended = false;
      while (!ended && at < bytes.length) {
        const pair = data.getUint8(at++);
        for (const nibble of [pair >> NIBBLE_BITS, pair & NIBBLE]) {
          ended ||= nibble === NIBBLE;
          if (!ended) text += REAL_CHARACTERS[nibble] ?? "";
        }
      }
      operands.push(Number(text));
    } else if (byte < Operand.Positive) operands.push(byte - Operand.Bias);
    else {
      const next = data.getUint8(at++);
      operands.push(
        byte < Operand.Negative
          ? (byte - Operand.Positive) * BYTE + next + Operand.Two
          : -(byte - Operand.Negative) * BYTE - next - Operand.Two,
      );
    }
  }
  return found;
}

/** The outlines in the CFF table of an OpenType font, in font units. */
export class CffOutlines {
  private constructor(
    private readonly global: readonly Uint8Array[],
    private readonly programs: readonly Uint8Array[],
    /** The subroutines of each font in the table, and which one a glyph belongs to. */
    private readonly local: ReadonlyArray<readonly Uint8Array[]>,
    private readonly select: (glyph: number) => number,
  ) {}
  static open(bytes: Uint8Array): CffOutlines | undefined {
    const cff = TableReader.open(bytes, "CFF ");
    if (!cff) return undefined;
    const names = readIndex(cff, cff.u8(HEADER_SIZE)),
      fonts = readIndex(cff, names.end),
      strings = readIndex(cff, fonts.end),
      global = readIndex(cff, strings.end);
    const [top] = fonts.items;
    if (!top) return undefined;
    const dictionary = readDictionary(top),
      programs = dictionary.get(Key.CharStrings)?.[0];
    if (!programs) return undefined;
    const several = dictionary.get(ESCAPED + EscapedKey.FontDicts)?.[0],
      select = dictionary.get(ESCAPED + EscapedKey.FontSelect)?.[0];
    const dictionaries = several ? readIndex(cff, several).items.map(readDictionary) : [dictionary];
    return new CffOutlines(
      global.items,
      readIndex(cff, programs).items,
      dictionaries.map((each) => subroutines(cff, each)),
      select ? (glyph) => selected(cff, select, glyph) : () => 0,
    );
  }
  segments(glyph: number): Segment[] | undefined {
    const program = this.programs[glyph];
    if (!program) return undefined;
    const runner = new CharstringRunner(this.global, this.local[this.select(glyph)] ?? []);
    runner.run(program);
    return runner.segments;
  }
}
function subroutines(cff: TableReader, dictionary: Dictionary): readonly Uint8Array[] {
  const [size = 0, at = 0] = dictionary.get(Key.Private) ?? [];
  if (!size) return [];
  const offset = readDictionary(cff.bytes(at, size)).get(Key.Subroutines)?.[0];
  return offset ? readIndex(cff, at + offset).items : [];
}
/** Which of its fonts draws a glyph of a table with several. */
function selected(cff: TableReader, at: number, glyph: number): number {
  if (cff.u8(at) === 0) return cff.u8(at + 1 + glyph);
  const ranges = cff.u16(at + RangeFormat.Count);
  for (let index = ranges - 1; index >= 0; index--) {
    const range = at + RangeFormat.First + index * RangeFormat.Bytes;
    if (glyph >= cff.u16(range)) return cff.u8(range + Uint16Array.BYTES_PER_ELEMENT);
  }
  return 0;
}
