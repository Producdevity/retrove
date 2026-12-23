import type { AffineTransform } from "../../core-graphics/affine";
import { applyToPoint } from "../../core-graphics/affine";
import { mapped, type Point, type Segment } from "../../core-graphics/paths";
import { nameCharacter, standardName } from "../../fonts/glyph-names";
import { byteText, findText, hexDigit, isSpace } from "../file/characters";
import { asciiHex } from "../file/encodings";
import { remembered, type OutlineFont } from "./outlines";

const Cipher = {
  File: 55_665,
  Program: 4330,
  First: 52_845,
  Second: 22_719,
  Mask: 0xffff,
} as const;
const BYTE_BITS = 8;
const SEED_BYTES = 4;
const MILLI = 0.001;
const DEFAULT_MATRIX: AffineTransform = [MILLI, 0, 0, MILLI, 0, 0];
const MAX_CALLS = 10;
const MAX_WORK = 100_000;
const Op = {
  HStem: 1,
  VStem: 3,
  VMoveTo: 4,
  RLineTo: 5,
  HLineTo: 6,
  VLineTo: 7,
  RRCurveTo: 8,
  Close: 9,
  Call: 10,
  Return: 11,
  Escape: 12,
  Width: 13,
  End: 14,
  RMoveTo: 21,
  HMoveTo: 22,
  VHCurveTo: 30,
  HVCurveTo: 31,
} as const;
const Escaped = { Accent: 6, Width: 7, Divide: 12, CallOther: 16, Pop: 17, SetPoint: 33 } as const;
const Other = { FlexEnd: 0, FlexStart: 1, FlexPoint: 2, Hints: 3 } as const;
const FirstNumber = 32;
const Small = { Two: 247, Negative: 251, Fixed: 255, Bias: 139, Base: 108 } as const;
/** A flex is a reference point and two curves. */
const FLEX_POINTS = 7;
const CURVE_POINTS = 3;
/** The PFB segment header: 0x80, a type and four length bytes. */
const Pfb = { Marker: 0x80, Header: 6, End: 3, Length: 2 } as const;

function decrypted(bytes: Uint8Array, key: number, skip: number): Uint8Array {
  let state = key;
  const plain = bytes.map((byte) => {
    const value = byte ^ (state >> BYTE_BITS);
    state = ((byte + state) * Cipher.First + Cipher.Second) & Cipher.Mask;
    return value;
  });
  return plain.subarray(skip);
}
/** The file without the segment headers of the PC format. */
function withoutSegments(bytes: Uint8Array): Uint8Array {
  if (bytes[0] !== Pfb.Marker) return bytes;
  const output = new Uint8Array(bytes.length);
  let length = 0;
  for (let at = 0; bytes[at] === Pfb.Marker && bytes[at + 1] !== Pfb.End;) {
    const size = [0, 1, SEED_BYTES >> 1, CURVE_POINTS].reduce(
      (sum, index) => sum + (bytes[at + Pfb.Length + index] ?? 0) * (1 << (index * BYTE_BITS)),
      0,
    );
    const part = bytes.subarray(at + Pfb.Header, at + Pfb.Header + size);
    output.set(part, length);
    length += part.length;
    at += Pfb.Header + size;
  }
  return output.subarray(0, length);
}

interface Program {
  readonly glyphs: ReadonlyMap<string, Uint8Array>;
  readonly subroutines: ReadonlyMap<number, Uint8Array>;
}

/** Runs a Type 1 glyph program. */
class Type1Runner {
  private x = 0;
  private y = 0;
  private work = 0;
  private ended = false;
  private stack: number[] = [];
  private posted: number[] = [];
  private flexing: Point[] | undefined;
  readonly segments: Segment[] = [];
  constructor(private readonly program: Program) {}

  run(code: Uint8Array, depth = 0): readonly Segment[] {
    for (let at = 0; at < code.length && !this.ended;) {
      if (++this.work > MAX_WORK) throw new Error("A glyph program does not end.");
      const byte = code[at++] ?? 0;
      if (byte >= FirstNumber) {
        at += this.number(code, at, byte);
        continue;
      }
      if (byte === Op.Return) break;
      if (byte === Op.Call) {
        const inner = this.program.subroutines.get(this.stack.pop() ?? -1);
        if (inner && depth < MAX_CALLS) this.run(inner, depth + 1);
      } else if (byte === Op.Escape) this.escape(code[at++] ?? 0);
      else {
        this.draw(byte);
        this.stack = [];
      }
    }
    return this.segments;
  }
  private number(code: Uint8Array, at: number, byte: number): number {
    const next = code[at] ?? 0;
    if (byte < Small.Two) {
      this.stack.push(byte - Small.Bias);
      return 0;
    }
    if (byte < Small.Fixed) {
      this.stack.push(
        byte < Small.Negative
          ? ((byte - Small.Two) << BYTE_BITS) + next + Small.Base
          : -((byte - Small.Negative) << BYTE_BITS) - next - Small.Base,
      );
      return 1;
    }
    let value = 0;
    for (let index = 0; index < SEED_BYTES; index++)
      value = (value << BYTE_BITS) | (code[at + index] ?? 0);
    this.stack.push(value);
    return SEED_BYTES;
  }
  private move(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
    if (this.flexing) this.flexing.push([this.x, this.y]);
    else this.segments.push({ op: "move", to: [this.x, this.y] });
  }
  private line(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
    this.segments.push({ op: "line", to: [this.x, this.y] });
  }
  private curve(a: number, b: number, c: number, d: number, e: number, f: number): void {
    const first: Point = [this.x + a, this.y + b],
      second: Point = [first[0] + c, first[1] + d];
    this.x = second[0] + e;
    this.y = second[1] + f;
    this.segments.push({ op: "curve", first, second, to: [this.x, this.y] });
  }
  private draw(operator: number): void {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = this.stack;
    switch (operator) {
      case Op.Width:
        this.x = a;
        break;
      case Op.RMoveTo:
        this.move(a, b);
        break;
      case Op.HMoveTo:
        this.move(a, 0);
        break;
      case Op.VMoveTo:
        this.move(0, a);
        break;
      case Op.RLineTo:
        this.line(a, b);
        break;
      case Op.HLineTo:
        this.line(a, 0);
        break;
      case Op.VLineTo:
        this.line(0, a);
        break;
      case Op.RRCurveTo:
        this.curve(a, b, c, d, e, f);
        break;
      case Op.VHCurveTo:
        this.curve(0, a, b, c, d, 0);
        break;
      case Op.HVCurveTo:
        this.curve(a, 0, b, c, 0, d);
        break;
      case Op.Close:
        this.segments.push({ op: "close" });
        break;
      case Op.End:
        this.ended = true;
    }
  }
  private escape(operator: number): void {
    if (operator === Escaped.Divide) {
      const divisor = this.stack.pop() ?? 1,
        value = this.stack.pop() ?? 0;
      this.stack.push(value / (divisor || 1));
      return;
    }
    if (operator === Escaped.CallOther) return this.other();
    if (operator === Escaped.Pop) {
      this.stack.push(this.posted.pop() ?? 0);
      return;
    }
    const [a = 0, b = 0, c = 0, d = 0, e = 0] = this.stack;
    if (operator === Escaped.Width) {
      this.x = a;
      this.y = b;
    } else if (operator === Escaped.Accent) this.accent(this.x - a + b, c, d, e);
    this.stack = [];
  }
  private accent(dx: number, dy: number, base: number, accent: number): void {
    const piece = (code: number) => {
      const program = this.program.glyphs.get(standardName(code) ?? "");
      return program ? new Type1Runner(this.program).run(program) : [];
    };
    this.segments.push(
      ...piece(base),
      ...piece(accent).map((segment) => mapped(segment, ([x, y]) => [x + dx, y + dy], 1)),
    );
    this.ended = true;
  }
  private other(): void {
    const kind = this.stack.pop() ?? 0,
      count = Math.max(0, this.stack.pop() ?? 0);
    const operands = count ? this.stack.splice(-count) : [];
    if (kind === Other.FlexStart) this.flexing = [];
    else if (kind === Other.FlexEnd) {
      const points = this.flexing ?? [];
      this.flexing = undefined;
      if (points.length === FLEX_POINTS)
        for (let at = 1; at < FLEX_POINTS; at += CURVE_POINTS) {
          const [first, second, to] = points.slice(at, at + CURVE_POINTS);
          if (first && second && to) this.segments.push({ op: "curve", first, second, to });
        }
      this.posted = [this.y, this.x];
    } else if (kind === Other.Hints) this.posted = [CURVE_POINTS];
    else if (kind !== Other.FlexPoint) this.posted = operands.reverse();
  }
}

/** Finds `name length RD bytes` entries, which hold programs after a few random bytes. */
function readPrograms(plain: Uint8Array): Program {
  const text = byteText(plain),
    seed = Number(/\/lenIV\s+(\d+)/u.exec(text)?.[1] ?? SEED_BYTES);
  const glyphs = new Map<string, Uint8Array>(),
    subroutines = new Map<number, Uint8Array>();
  const entry = /(?:dup\s+(\d+)|\/([^\s/{}[\]()<>%]+))\s+(\d+)\s+(?:RD|-\||\S{1,3})\s/gu;
  const start = text.indexOf("/Subrs"),
    programs = text.indexOf("/CharStrings");
  entry.lastIndex = Math.max(0, start < 0 ? programs : Math.min(start, programs));
  for (let match = entry.exec(text); match; match = entry.exec(text)) {
    const [whole, index, name, size] = match;
    if (name === "CharStrings" || name === "Subrs") {
      entry.lastIndex = match.index + name.length + 1;
      continue;
    }
    const from = match.index + whole.length,
      code = decrypted(plain.subarray(from, from + Number(size)), Cipher.Program, seed);
    if (index !== undefined) subroutines.set(Number(index), code);
    else if (name !== undefined && match.index > programs) glyphs.set(name, code);
    else continue;
    entry.lastIndex = from + Number(size);
  }
  return { glyphs, subroutines };
}

/** The outlines of a Type 1 font file, or undefined when it cannot be read. */
export function type1Outlines(file: Uint8Array): OutlineFont | undefined {
  const bytes = withoutSegments(file),
    marker = findText(bytes, "eexec");
  if (marker < 0) return undefined;
  let start = marker + "eexec".length;
  while (isSpace(bytes[start])) start++;
  const body = bytes.subarray(start);
  const hex = body.subarray(0, SEED_BYTES).every((byte) => hexDigit(byte) >= 0);
  const plain = decrypted(hex ? asciiHex(body, bytes.length) : body, Cipher.File, SEED_BYTES);
  const program = readPrograms(plain),
    names = [...program.glyphs.keys()];
  if (!names.length) return undefined;
  const clear = byteText(bytes.subarray(0, marker));
  const numbers = /\/FontMatrix\s*\[([^\]]*)\]/u.exec(clear)?.[1]?.trim().split(/\s+/u).map(Number);
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = numbers ?? DEFAULT_MATRIX;
  const matrix: AffineTransform = [a, b, c, d, e, f];
  const codes = new Map(
    [...clear.matchAll(/dup\s+(\d+)\s*\/(\S+)\s+put/gu)].map(([, code, name]) => [
      Number(code),
      name ?? "",
    ]),
  );
  // Glyph 0 stands for a missing one, so the names count from 1.
  const named = (name: string) => names.indexOf(name) + 1;
  return {
    outline: remembered((glyph) => {
      const code = program.glyphs.get(names[glyph - 1] ?? "");
      if (!code) return [];
      return new Type1Runner(program)
        .run(code)
        .map((segment) => mapped(segment, ([x, y]) => applyToPoint(matrix, x, y), 1));
    }),
    named,
    encoded: (code) => named((codes.size ? codes.get(code) : standardName(code)) ?? ""),
    identified: (identifier) => identifier,
    character: (character) => names.findIndex((name) => nameCharacter(name) === character) + 1,
  };
}
