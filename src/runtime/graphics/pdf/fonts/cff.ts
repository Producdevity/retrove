import type { Segment } from "../../core-graphics/paths";
import { mapped } from "../../core-graphics/paths";
import { applyToPoint, type AffineTransform } from "../../core-graphics/affine";
import { CFF_STRINGS, nameCharacter, standardName } from "../../fonts/glyph-names";
import { CharstringRunner, type Subroutines } from "./charstrings";
import { remembered, type OutlineFont } from "./outlines";

const BYTE_BITS = 8;
const WORD_BYTES = 4;
const SHORT_BYTES = 2;
const HEADER_SIZE = 2;
const NIBBLE = 4;
const NIBBLE_MASK = 15;
/** The characters of a packed decimal's nibbles; `f` ends it. */
const DECIMAL = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "E", "E-", "", "-"];
/** Two-byte operators are numbered after this. */
const ESCAPED = 0x0c00;
const Key = {
  Charset: 15,
  Encoding: 16,
  CharStrings: 17,
  Private: 18,
  Subrs: 19,
  FontMatrix: 0x0c07,
  Ros: 0x0c1e,
  FdArray: 0x0c24,
  FdSelect: 0x0c25,
} as const;
const Token = { Escape: 12, Short: 28, Long: 29, Decimal: 30, FirstNumber: 32 } as const;
const Small = { Two: 247, Negative: 251, Bias: 139, Base: 108 } as const;
const MILLI = 0.001;
const DEFAULT_MATRIX: AffineTransform = [MILLI, 0, 0, MILLI, 0, 0];
const IDENTITY: AffineTransform = [1, 0, 0, 1, 0, 0];
const PREDEFINED_CHARSETS = 3;
const SUPPLEMENT = 0x80;
const RANGES = 3;

type Dictionary = ReadonlyMap<number, readonly number[]>;

function decimal(data: DataView, at: number): { value: number; next: number } {
  let text = "";
  for (let next = at; ; next++) {
    const byte = data.getUint8(next);
    for (const nibble of [byte >> NIBBLE, byte & NIBBLE_MASK]) {
      if (nibble === NIBBLE_MASK) return { value: Number(text) || 0, next: next + 1 };
      text += DECIMAL[nibble] ?? "";
    }
  }
}
function readDictionary(bytes: Uint8Array): Dictionary {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    entries = new Map<number, readonly number[]>();
  let operands: number[] = [];
  for (let at = 0; at < bytes.length;) {
    const byte = data.getUint8(at++);
    if (byte === Token.Short) {
      operands.push(data.getInt16(at));
      at += SHORT_BYTES;
    } else if (byte === Token.Long) {
      operands.push(data.getInt32(at));
      at += WORD_BYTES;
    } else if (byte === Token.Decimal) {
      const { value, next } = decimal(data, at);
      operands.push(value);
      at = next;
    } else if (byte >= Small.Negative)
      operands.push(-((byte - Small.Negative) << BYTE_BITS) - data.getUint8(at++) - Small.Base);
    else if (byte >= Small.Two)
      operands.push(((byte - Small.Two) << BYTE_BITS) + data.getUint8(at++) + Small.Base);
    else if (byte >= Token.FirstNumber) operands.push(byte - Small.Bias);
    else {
      entries.set(byte === Token.Escape ? ESCAPED + data.getUint8(at++) : byte, operands);
      operands = [];
    }
  }
  return entries;
}

class CffFile {
  private readonly data: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  byte(at: number): number {
    return this.data.getUint8(at);
  }
  short(at: number): number {
    return this.data.getUint16(at);
  }
  /** The entries of an INDEX and where it ends. */
  index(start: number): { items: Uint8Array[]; end: number } {
    const count = this.short(start);
    if (!count) return { items: [], end: start + SHORT_BYTES };
    const width = this.byte(start + SHORT_BYTES),
      offsets = start + SHORT_BYTES + 1,
      base = offsets + (count + 1) * width - 1;
    const offset = (index: number) => {
      let value = 0;
      for (let at = 0; at < width; at++)
        value = value * (1 << BYTE_BITS) + this.byte(offsets + index * width + at);
      return value;
    };
    const items = Array.from({ length: count }, (_, index) =>
      this.bytes.subarray(base + offset(index), base + offset(index + 1)),
    );
    return { items, end: base + offset(count) };
  }
}

/** The string or character identifier of every glyph. */
function readCharset(file: CffFile, offset: number, count: number): number[] {
  const charset = [0];
  if (offset < PREDEFINED_CHARSETS) return Array.from({ length: count }, (_, glyph) => glyph);
  const format = file.byte(offset);
  for (let at = offset + 1; charset.length < count;) {
    const first = file.short(at);
    at += SHORT_BYTES;
    if (!format) {
      charset.push(first);
      continue;
    }
    const left = format === 1 ? file.byte(at) : file.short(at);
    at += format === 1 ? 1 : SHORT_BYTES;
    for (let index = 0; index <= left; index++) charset.push(first + index);
  }
  return charset;
}
/** The font's own encoding as glyphs by code; undefined for the standard one. */
function readEncoding(file: CffFile, offset: number): Map<number, number> | undefined {
  if (offset <= 1) return undefined;
  const format = file.byte(offset) & ~SUPPLEMENT,
    count = file.byte(offset + 1),
    codes = new Map<number, number>();
  let glyph = 1;
  for (let index = 0; index < count; index++) {
    if (!format) {
      codes.set(file.byte(offset + SHORT_BYTES + index), glyph++);
      continue;
    }
    const at = offset + SHORT_BYTES + index * SHORT_BYTES;
    for (let left = 0; left <= file.byte(at + 1); left++) codes.set(file.byte(at) + left, glyph++);
  }
  return codes;
}
/** The number of the font dictionary each glyph of a character-identified font uses. */
function readSelection(file: CffFile, offset: number, count: number): number[] {
  if (!file.byte(offset))
    return Array.from({ length: count }, (_, glyph) => file.byte(offset + 1 + glyph));
  const ranges = file.short(offset + 1),
    selection: number[] = [];
  for (let range = 0; range < ranges; range++) {
    const at = offset + 1 + SHORT_BYTES + range * RANGES;
    const end = Math.min(count, file.short(at + RANGES));
    while (selection.length < end) selection.push(file.byte(at + SHORT_BYTES));
  }
  return selection;
}

interface Part {
  readonly subroutines: Subroutines;
  readonly matrix: AffineTransform | undefined;
}
const matrixIn = (dictionary: Dictionary): AffineTransform | undefined => {
  const values = dictionary.get(Key.FontMatrix);
  if (!values) return undefined;
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = values;
  return [a, b, c, d, e, f];
};
function readPart(file: CffFile, dictionary: Dictionary, global: readonly Uint8Array[]): Part {
  const [size = 0, offset = 0] = dictionary.get(Key.Private) ?? [];
  const own = readDictionary(file.bytes.subarray(offset, offset + size));
  const [subrs] = own.get(Key.Subrs) ?? [];
  return {
    subroutines: { global, local: subrs ? file.index(offset + subrs).items : [] },
    matrix: matrixIn(dictionary),
  };
}

interface CffFont {
  readonly programs: readonly Uint8Array[];
  readonly parts: readonly Part[];
  readonly selection: readonly number[];
  readonly matrix: AffineTransform;
  readonly charset: readonly number[];
  readonly encoding: ReadonlyMap<number, number> | undefined;
  readonly strings: readonly Uint8Array[];
  readonly identified: boolean;
}
function readFont(bytes: Uint8Array): CffFont | undefined {
  const file = new CffFile(bytes);
  const names = file.index(file.byte(HEADER_SIZE)),
    tops = file.index(names.end),
    strings = file.index(tops.end),
    global = file.index(strings.end).items;
  const top = tops.items[0] && readDictionary(tops.items[0]),
    [charStrings] = top?.get(Key.CharStrings) ?? [];
  if (!top || !charStrings) return undefined;
  const programs = file.index(charStrings).items,
    count = programs.length,
    identified = top.has(Key.Ros);
  const [fonts] = top.get(Key.FdArray) ?? [],
    [select] = top.get(Key.FdSelect) ?? [];
  const parts =
    identified && fonts
      ? file.index(fonts).items.map((item) => readPart(file, readDictionary(item), global))
      : [readPart(file, top, global)];
  const own = matrixIn(top);
  return {
    ...{ programs, parts, identified },
    strings: strings.items,
    matrix:
      identified && parts.some((part) => part.matrix) ? (own ?? IDENTITY) : (own ?? DEFAULT_MATRIX),
    selection: identified && select ? readSelection(file, select, count) : [],
    charset: readCharset(file, top.get(Key.Charset)?.[0] ?? 0, count),
    encoding: readEncoding(file, top.get(Key.Encoding)?.[0] ?? 0),
  };
}

const glyphName = (font: CffFont, identifier: number): string => {
  const known = CFF_STRINGS[identifier];
  if (known !== undefined) return known;
  return String.fromCharCode(...(font.strings[identifier - CFF_STRINGS.length] ?? []));
};

/** The outlines of a bare CFF font, or undefined when it cannot be read. */
export function cffOutlines(bytes: Uint8Array): OutlineFont | undefined {
  let font: CffFont | undefined;
  try {
    font = readFont(bytes);
  } catch {
    return undefined;
  }
  if (!font) return undefined;
  const { programs, parts, selection, matrix, charset, encoding, identified } = font;
  const whole = font;
  let names: ReadonlyMap<string, number> | undefined;
  const named = (name: string) => {
    names ??= new Map(charset.map((identifier, glyph) => [glyphName(whole, identifier), glyph]));
    return names.get(name) ?? 0;
  };
  const program = (glyph: number): Segment[] => {
    const code = programs[glyph],
      part = parts[selection[glyph] ?? 0];
    if (!code || !part) return [];
    const runner = new CharstringRunner(part.subroutines);
    const segments = [...runner.run(code)];
    const { accents } = runner;
    if (!accents) return segments;
    const piece = (standard: number) => {
      const base = programs[named(standardName(standard) ?? "")];
      return base ? new CharstringRunner(part.subroutines).run(base) : [];
    };
    const [dx, dy] = accents.at;
    return [
      ...segments,
      ...piece(accents.base),
      ...piece(accents.accent).map((segment) => mapped(segment, ([x, y]) => [x + dx, y + dy], 1)),
    ];
  };
  const placed: ReadonlyMap<number, number> = new Map(
    identified ? charset.map((identifier, glyph) => [identifier, glyph]) : [],
  );
  return {
    outline: remembered((glyph) => {
      const inner = parts[selection[glyph] ?? 0]?.matrix;
      return program(glyph).map((segment) =>
        mapped(
          segment,
          ([x, y]) => {
            const point = identified && inner ? applyToPoint(inner, x, y) : ([x, y] as const);
            return applyToPoint(matrix, point[0], point[1]);
          },
          1,
        ),
      );
    }),
    named,
    encoded: (code) => (encoding ? (encoding.get(code) ?? 0) : named(standardName(code) ?? "")),
    identified: (identifier) => (identified ? (placed.get(identifier) ?? 0) : identifier),
    character: (character) => {
      if (identified) return 0;
      const found = charset.findIndex(
        (identifier) => nameCharacter(glyphName(whole, identifier)) === character,
      );
      return Math.max(0, found);
    },
  };
}
/** The glyph names of a CFF font in glyph order; undefined when it has none. */
export function cffNames(bytes: Uint8Array): readonly string[] | undefined {
  try {
    const font = readFont(bytes);
    if (!font || font.identified) return undefined;
    return font.charset.map((identifier) => glyphName(font, identifier));
  } catch {
    return undefined;
  }
}
