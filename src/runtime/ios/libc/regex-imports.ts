import { read32, write32, type GuestMemory } from "../../memory/guest-memory";
import { Argument } from "../objc/host";
import type { GuestImport } from "./guest-imports";
import {
  CompileFlag,
  ConvertFlag,
  ExecuteFlag,
  REGEX_ERRORS,
  REGEX_MAGIC,
  RegexCode,
  RegexError,
} from "./regex-constants";
import { translate, type Syntax } from "./regex-translate";

/** regex_t: magic, re_nsub, re_endp, then the handle that stands for re_g. */
const Layout = { Magic: 0, Groups: 4, End: 8, Handle: 12 } as const;
const OFFSET_BYTES = 8;
const MATCH_BYTES = 16;
const CHUNK = 256;
const HEX_RADIX = 16;
const UNMATCHED = -1n;

interface Compiled {
  readonly pattern: string;
  readonly flags: number;
  readonly groups: number;
  readonly noSubmatches: boolean;
  readonly variants: Map<string, RegExp>;
}

function bytesToText(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

/** The NUL-terminated bytes at an address, one JavaScript character per byte. */
function cString(cpu: GuestMemory, address: number): string {
  let text = "";
  for (let at = address; ;) {
    const chunk = cpu.read(at, CHUNK - (at % CHUNK));
    const end = chunk.indexOf(0);
    text += bytesToText(end < 0 ? chunk : chunk.subarray(0, end));
    if (end >= 0) return text;
    at += chunk.length;
  }
}

const syntaxOf = (flags: number, notBeginning: boolean, notEnd: boolean): Syntax => ({
  extended: !!(flags & CompileFlag.Extended),
  enhanced: !!(flags & CompileFlag.Enhanced),
  ignoreCase: !!(flags & CompileFlag.IgnoreCase),
  newline: !!(flags & CompileFlag.Newline),
  noSpecial: !!(flags & CompileFlag.NoSpecial),
  notBeginning,
  notEnd,
});

function variant(compiled: Compiled, notBeginning: boolean, notEnd: boolean): RegExp {
  const key = `${notBeginning}${notEnd}`;
  let expression = compiled.variants.get(key);
  if (!expression) {
    const { source } = translate(compiled.pattern, syntaxOf(compiled.flags, notBeginning, notEnd));
    expression = new RegExp(source, "d");
    compiled.variants.set(key, expression);
  }
  return expression;
}

function writeOffsets(cpu: GuestMemory, at: number, start: bigint, end: bigint): void {
  const bytes = new Uint8Array(MATCH_BYTES);
  const view = new DataView(bytes.buffer);
  view.setBigInt64(0, start, true);
  view.setBigInt64(OFFSET_BYTES, end, true);
  cpu.write(at, bytes);
}

class RegexEngine {
  readonly table = new Map<number, Compiled>();
  #nextHandle = 1;

  constructor(readonly cpu: GuestMemory) {}

  compile(preg: number, pattern: string, flags: number): number {
    if (!preg) return RegexCode.InvalidArgument;
    try {
      const { groups } = translate(pattern, syntaxOf(flags, false, false));
      const handle = this.#nextHandle++;
      const noSubmatches = !!(flags & CompileFlag.NoSubmatches);
      this.table.set(handle, { pattern, flags, groups, noSubmatches, variants: new Map() });
      write32(this.cpu, preg + Layout.Magic, REGEX_MAGIC);
      write32(this.cpu, preg + Layout.Groups, groups);
      write32(this.cpu, preg + Layout.Handle, handle);
      return RegexCode.Ok;
    } catch (error) {
      if (error instanceof RegexError) return error.code;
      if (error instanceof SyntaxError) return RegexCode.BadPattern;
      throw error;
    }
  }

  free(preg: number): void {
    this.table.delete(read32(this.cpu, preg + Layout.Handle));
    write32(this.cpu, preg + Layout.Magic, 0);
    write32(this.cpu, preg + Layout.Handle, 0);
  }

  /** The subject text of a regexec call: REG_STARTEND bounds, an explicit length, or up to the NUL. */
  subject(string: number, length: number | undefined, matches: number, flags: number) {
    const { cpu } = this;
    if (flags & ExecuteFlag.StartEnd) {
      if (!matches) return undefined;
      const start = read32(cpu, matches),
        end = read32(cpu, matches + OFFSET_BYTES);
      return end < start ? undefined : bytesToText(cpu.read(string + start, end - start));
    }
    return length === undefined ? cString(cpu, string) : bytesToText(cpu.read(string, length));
  }

  execute(preg: number, text: string, count: number, matches: number, flags: number): number {
    const { cpu } = this;
    const compiled =
      read32(cpu, preg + Layout.Magic) === REGEX_MAGIC
        ? this.table.get(read32(cpu, preg + Layout.Handle))
        : undefined;
    if (!compiled) return RegexCode.BadPattern;
    const expression = variant(
      compiled,
      !!(flags & ExecuteFlag.NotBeginning),
      !!(flags & ExecuteFlag.NotEnd),
    );
    const found = expression.exec(text);
    if (!found) return RegexCode.NoMatch;
    if (compiled.noSubmatches || !matches) return RegexCode.Ok;
    const base = BigInt(flags & ExecuteFlag.StartEnd ? read32(cpu, matches) : 0);
    for (let index = 0; index < count; index++) {
      const span = found.indices?.[index];
      const at = matches + index * MATCH_BYTES;
      if (span) writeOffsets(cpu, at, base + BigInt(span[0]), base + BigInt(span[1]));
      else writeOffsets(cpu, at, UNMATCHED, UNMATCHED);
    }
    return RegexCode.Ok;
  }

  /** regexec and regnexec: the sized form carries the subject length before the match count. */
  run(a: (n: number) => number, sized: boolean): number {
    const shift = sized ? 1 : 0;
    const [count, matches, flags] = [
      a(Argument.Third + shift),
      a(Argument.Fourth + shift),
      a(Argument.Fifth + shift),
    ];
    const text = this.subject(a(1), sized ? a(Argument.Third) : undefined, matches, flags);
    if (text === undefined) return RegexCode.InvalidArgument;
    return this.execute(a(0), text, count, matches, flags);
  }

  errorText(a: (n: number) => number): number {
    const { cpu } = this;
    const [code, preg, buffer, size] = [a(0), a(1), a(Argument.Third), a(Argument.Fourth)];
    let text: string;
    if (code === ConvertFlag.NameToNumber) {
      const name = cString(cpu, read32(cpu, preg + Layout.End));
      text = String(
        Math.max(
          REGEX_ERRORS.findIndex((entry) => entry.name === name),
          0,
        ),
      );
    } else {
      const target = code & ~ConvertFlag.NumberToName;
      const entry = REGEX_ERRORS[target];
      if (code & ConvertFlag.NumberToName)
        text = entry?.name ?? `REG_0x${target.toString(HEX_RADIX)}`;
      else text = entry?.text ?? "*** unknown regexp error code ***";
    }
    const bytes = new TextEncoder().encode(text);
    if (size) {
      const out = new Uint8Array(Math.min(bytes.length, size - 1) + 1);
      out.set(bytes.subarray(0, out.length - 1));
      cpu.write(buffer, out);
    }
    return bytes.length + 1;
  }
}

export function regexImports(cpu: GuestMemory): Record<string, GuestImport> {
  const engine = new RegexEngine(cpu);
  return {
    _regcomp: (a) => engine.compile(a(0), cString(cpu, a(1)), a(Argument.Third)),
    _regncomp: (a) =>
      engine.compile(a(0), bytesToText(cpu.read(a(1), a(Argument.Third))), a(Argument.Fourth)),
    _regexec: (a) => engine.run(a, false),
    _regnexec: (a) => engine.run(a, true),
    _regfree: (a) => engine.free(a(0)),
    _regerror: (a) => engine.errorText(a),
  };
}
