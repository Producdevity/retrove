import { read32, readCStringBytes, write32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import { byteString } from "./byte-string";

export const Flag = { Permute: 1, AllArguments: 2, LongOnly: 4 } as const;
const HasArgument = { None: 0, Required: 1, Optional: 2 } as const;
const OPTION_BYTES = 16;
const Field = { Name: 0, HasArgument: 4, Flag: 8, Value: 12 } as const;
const END = -1;
const OPTIONAL_OFFSET = 2;
const BAD_CHARACTER = 63;
const MISSING_ARGUMENT = 58;
const IN_ORDER = 1;
const Char = { Colon: 58, Minus: 45, Plus: 43, Equals: 61, W: 87, Semicolon: 59 } as const;

type Words = { optarg: number; optind: number; opterr: number; optopt: number; optreset: number };
const NAMES: Record<keyof Words, string> = {
  optarg: "_optarg",
  optind: "_optind",
  opterr: "_opterr",
  optopt: "_optopt",
  optreset: "_optreset",
};

export interface GetoptCall {
  readonly argc: number;
  readonly argv: number;
  readonly options: number;
  readonly longOptions: number;
  readonly index: number;
  readonly flags: number;
}

/** BSD getopt_long: scanning state lives here, the public variables in guest data words. */
export class Getopt {
  private place = 0;
  private nonoptionStart = END;
  private nonoptionEnd = END;
  readonly messages: string[] = [];

  constructor(
    private readonly cpu: GuestMemory,
    private readonly data: ReadonlyMap<string, number>,
    private readonly programName: string,
    private readonly illegalWord: string,
  ) {}

  private word(name: keyof Words): number {
    return read32(this.cpu, this.data.get(NAMES[name]) ?? 0) | 0;
  }
  private set(name: keyof Words, value: number): void {
    const address = this.data.get(NAMES[name]);
    if (address) write32(this.cpu, address, value);
  }
  private byte(address: number): number {
    return address ? (this.cpu.read(address, 1)[0] ?? 0) : 0;
  }
  private text(address: number): string {
    return byteString(readCStringBytes(this.cpu, address));
  }
  private argument(argv: number, index: number): number {
    return read32(this.cpu, argv + index * WORD_BYTES);
  }
  private warn(options: string, text: string): void {
    if (this.word("opterr") && options[0] !== ":")
      this.messages.push(`${this.programName}: ${text}\n`);
  }

  private permute(start: number, end: number, optionEnd: number, argv: number): void {
    const nonoptions = end - start,
      options = optionEnd - end;
    const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
    const cycles = gcd(nonoptions, options),
      length = (optionEnd - start) / cycles;
    for (let i = 0; i < cycles; i++) {
      const first = end + i;
      let position = first;
      for (let j = 0; j < length; j++) {
        position += position >= end ? -nonoptions : options;
        const held = this.argument(argv, position);
        write32(this.cpu, argv + position * WORD_BYTES, this.argument(argv, first));
        write32(this.cpu, argv + first * WORD_BYTES, held);
      }
    }
  }

  private finish(call: GetoptCall): number {
    this.place = 0;
    if (this.nonoptionEnd !== END) {
      this.permute(this.nonoptionStart, this.nonoptionEnd, this.word("optind"), call.argv);
      this.set("optind", this.word("optind") - (this.nonoptionEnd - this.nonoptionStart));
    } else if (this.nonoptionStart !== END) this.set("optind", this.nonoptionStart);
    this.nonoptionStart = this.nonoptionEnd = END;
    return END;
  }

  private longOption(call: GetoptCall, options: string, shortToo: boolean): number {
    const argument = this.text(this.place);
    const equals = argument.indexOf("=");
    const length = equals < 0 ? argument.length : equals;
    this.set("optind", this.word("optind") + 1);
    let match = -1,
      exact = false,
      ambiguous = false;
    const field = (index: number, offset: number): number =>
      read32(this.cpu, call.longOptions + index * OPTION_BYTES + offset);
    for (let i = 0; field(i, Field.Name); i++) {
      const name = this.text(field(i, Field.Name));
      if (!name.startsWith(argument.slice(0, length))) continue;
      if (name.length === length) {
        match = i;
        exact = true;
        break;
      }
      if (shortToo && length === 1) continue;
      if (match === -1) match = i;
      else if (
        call.flags & Flag.LongOnly ||
        field(i, Field.HasArgument) !== field(match, Field.HasArgument) ||
        field(i, Field.Flag) !== field(match, Field.Flag) ||
        field(i, Field.Value) !== field(match, Field.Value)
      )
        ambiguous = true;
    }
    if (!exact && ambiguous) {
      this.warn(options, `ambiguous option -- ${argument.slice(0, length)}`);
      this.set("optopt", 0);
      return BAD_CHARACTER;
    }
    if (match === -1) {
      if (shortToo) {
        this.set("optind", this.word("optind") - 1);
        return END;
      }
      this.warn(options, `unknown option -- ${argument}`);
      this.set("optopt", 0);
      return BAD_CHARACTER;
    }
    return this.finishLong(call, options, match, equals, argument.slice(0, length));
  }

  private finishLong(
    call: GetoptCall,
    options: string,
    match: number,
    equals: number,
    shown: string,
  ): number {
    const field = (offset: number): number =>
      read32(this.cpu, call.longOptions + match * OPTION_BYTES + offset);
    const has = field(Field.HasArgument),
      flag = field(Field.Flag),
      value = field(Field.Value) | 0;
    const bad = options[0] === ":" ? MISSING_ARGUMENT : BAD_CHARACTER;
    const reportedValue = flag ? 0 : value;
    if (has === HasArgument.None && equals >= 0) {
      this.warn(options, `option doesn't take an argument -- ${shown}`);
      this.set("optopt", reportedValue);
      return bad;
    }
    if (has !== HasArgument.None) {
      if (equals >= 0) this.set("optarg", this.place + equals + 1);
      else if (has === HasArgument.Required) {
        this.set("optarg", this.argument(call.argv, this.word("optind")));
        this.set("optind", this.word("optind") + 1);
      }
    }
    if (has === HasArgument.Required && !this.word("optarg")) {
      this.warn(options, `option requires an argument -- ${this.text(this.place)}`);
      this.set("optopt", reportedValue);
      this.set("optind", this.word("optind") - 1);
      return bad;
    }
    if (call.index) write32(this.cpu, call.index, match);
    if (!flag) return value;
    write32(this.cpu, flag, value);
    return 0;
  }

  /** Advances to the next argument; returns undefined when scanning continues inside one. */
  private nextArgument(call: GetoptCall, options: string, flags: number): number | undefined {
    this.set("optreset", 0);
    if (this.word("optind") >= call.argc) return this.finish(call);
    const index = this.word("optind");
    this.place = this.argument(call.argv, index);
    const first = this.byte(this.place),
      second = this.byte(this.place + 1);
    if (first !== Char.Minus || (!second && !options.includes("-"))) {
      this.place = 0;
      if (flags & Flag.AllArguments) {
        this.set("optarg", this.argument(call.argv, index));
        this.set("optind", index + 1);
        return IN_ORDER;
      }
      if (!(flags & Flag.Permute)) return END;
      if (this.nonoptionStart === END) this.nonoptionStart = index;
      else if (this.nonoptionEnd !== END) {
        this.permute(this.nonoptionStart, this.nonoptionEnd, index, call.argv);
        this.nonoptionStart = index - (this.nonoptionEnd - this.nonoptionStart);
        this.nonoptionEnd = END;
      }
      this.set("optind", index + 1);
      return this.nextArgument(call, options, flags);
    }
    if (this.nonoptionStart !== END && this.nonoptionEnd === END) this.nonoptionEnd = index;
    if (second && this.byte(++this.place) === Char.Minus && !this.byte(this.place + 1)) {
      this.set("optind", index + 1);
      return this.finish(call);
    }
    return undefined;
  }

  /** getopt_internal; returns the option character, -1 at the end, '?' or ':' on errors. */
  run(call: GetoptCall): number {
    if (!call.options) return END;
    let flags = call.flags,
      options = this.text(call.options);
    if (options[0] === "+") flags &= ~Flag.Permute;
    else if (options[0] === "-") flags |= Flag.AllArguments;
    if (options[0] === "+" || options[0] === "-") options = options.slice(1);
    if (this.word("optind") === 0) {
      this.set("optind", 1);
      this.set("optreset", 1);
    }
    this.set("optarg", 0);
    if (this.word("optreset")) this.nonoptionStart = this.nonoptionEnd = END;
    if (this.word("optreset") || !this.byte(this.place)) {
      const early = this.nextArgument(call, options, flags);
      if (early !== undefined) return early;
    }
    const argumentStart = this.argument(call.argv, this.word("optind"));
    if (call.longOptions && this.place !== argumentStart) {
      const dashed = this.byte(this.place) === Char.Minus;
      if (dashed || flags & Flag.LongOnly) {
        let shortToo = false;
        if (dashed) this.place++;
        else {
          const letter = String.fromCharCode(this.byte(this.place));
          shortToo = letter !== ":" && options.includes(letter);
        }
        const found = this.longOption(call, options, shortToo);
        if (found !== END) {
          this.place = 0;
          return found;
        }
      }
    }
    return this.shortOption(call, options);
  }

  private shortOption(call: GetoptCall, options: string): number {
    const letter = this.byte(this.place++);
    const at = options.indexOf(String.fromCharCode(letter));
    const bad = options[0] === ":" ? MISSING_ARGUMENT : BAD_CHARACTER;
    if (letter === Char.Colon || (letter === Char.Minus && this.byte(this.place)) || at < 0) {
      if (letter === Char.Minus && !this.byte(this.place)) return END;
      if (!this.byte(this.place)) this.set("optind", this.word("optind") + 1);
      this.warn(options, `${this.illegalWord} -- ${String.fromCharCode(letter)}`);
      this.set("optopt", letter);
      return BAD_CHARACTER;
    }
    if (call.longOptions && letter === Char.W && options.charCodeAt(at + 1) === Char.Semicolon)
      return this.attachedLong(call, options, letter, bad);
    if (options.charCodeAt(at + 1) !== Char.Colon) {
      if (!this.byte(this.place)) this.set("optind", this.word("optind") + 1);
      return letter;
    }
    this.set("optarg", 0);
    if (this.byte(this.place)) this.set("optarg", this.place);
    else if (options.charCodeAt(at + OPTIONAL_OFFSET) !== Char.Colon) {
      this.set("optind", this.word("optind") + 1);
      if (this.word("optind") >= call.argc) return this.missing(options, letter, bad);
      this.set("optarg", this.argument(call.argv, this.word("optind")));
    }
    this.place = 0;
    this.set("optind", this.word("optind") + 1);
    return letter;
  }

  private missing(options: string, letter: number, bad: number): number {
    this.place = 0;
    this.warn(options, `option requires an argument -- ${String.fromCharCode(letter)}`);
    this.set("optopt", letter);
    return bad;
  }

  private attachedLong(call: GetoptCall, options: string, letter: number, bad: number): number {
    if (!this.byte(this.place)) {
      this.set("optind", this.word("optind") + 1);
      if (this.word("optind") >= call.argc) return this.missing(options, letter, bad);
      this.place = this.argument(call.argv, this.word("optind"));
    }
    const found = this.longOption(call, options, false);
    this.place = 0;
    return found;
  }
}
