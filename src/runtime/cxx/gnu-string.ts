import type { GuestArguments } from "../ios/objc/host";

/** GNU libstdc++ copy-on-write string _Rep header before the characters: length, capacity, refcount. */
const Rep = { Length: 0, Capacity: 4, RefCount: 8, Bytes: 12 } as const;
/** _S_empty_rep_storage is four words: an empty _Rep and its terminator. */
const EMPTY_REP_BYTES = 16;
const NPOS = 0xffffffff;
/** libstdc++'s _S_max_size: (npos - sizeof(_Rep) - 1) / 4. */
const MAX_SIZE_DIVISOR = 4;
const MAX_SIZE = Math.floor((NPOS - Rep.Bytes - 1) / MAX_SIZE_DIVISOR);
const TERMINATOR = 1;
const GROWTH = 2;
const Arg = { Self: 0, Text: 1, Length: 2 } as const;
const MutateArg = { Position: 1, Removed: 2, Added: 3 } as const;
/** std::string::_Rep::_S_terminal is a single char (value 0); a word keeps the data symbol aligned. */
const TERMINAL_BYTES = 4;

export interface StringHost {
  read(pointer: number): number;
  write(pointer: number, value: number): void;
  readBytes(pointer: number, length: number): Uint8Array;
  /** The bytes before the NUL of the C string at `pointer`. */
  readCString(pointer: number): Uint8Array;
  writeBytes(pointer: number, bytes: Uint8Array): void;
  allocate(bytes: number): number;
  free(pointer: number): void;
  zero(bytes: number): number;
  /** Throws std::length_error with the message; never returns normally. */
  lengthError(message: string): unknown;
}
type Imports = Record<string, (args: GuestArguments) => unknown>;
export const EMPTY_REP_SYMBOL = "__ZNSs4_Rep20_S_empty_rep_storageE";
export const TERMINAL_SYMBOL = "__ZNSs4_Rep11_S_terminalE";

/** The out-of-line std::string members that old iOS apps import from libstdc++.6. */
export class CowStrings {
  readonly emptyRep: number;
  readonly terminal: number;
  constructor(private readonly host: StringHost) {
    this.emptyRep = host.zero(EMPTY_REP_BYTES);
    this.terminal = host.zero(TERMINAL_BYTES);
  }
  private rep(self: number): number {
    return this.host.read(self) - Rep.Bytes;
  }
  private field(self: number, offset: number): number {
    return this.host.read(this.rep(self) + offset);
  }
  private shared(self: number): boolean {
    return (this.field(self, Rep.RefCount) | 0) > 0;
  }
  private dispose(rep: number): void {
    if (rep === this.emptyRep) return;
    const count = this.host.read(rep + Rep.RefCount) | 0;
    if (count <= 0) this.host.free(rep);
    else this.host.write(rep + Rep.RefCount, count - 1);
  }
  private setRepLength(rep: number, length: number): void {
    this.host.write(rep + Rep.RefCount, 0);
    this.host.write(rep + Rep.Length, length);
    this.host.writeBytes(rep + Rep.Bytes + length, new Uint8Array(TERMINATOR));
  }
  private setLength(self: number, length: number): void {
    const rep = this.rep(self);
    if (rep !== this.emptyRep) this.setRepLength(rep, length);
  }
  /** A rep of at least `capacity` that nothing shares, grown the way _Rep::_S_create grows it. */
  private create(capacity: number, old: number): number {
    const grown = capacity > old && capacity < GROWTH * old ? GROWTH * old : capacity;
    const rep = this.host.allocate(Rep.Bytes + grown + TERMINATOR);
    if (!rep) throw new Error("std::string allocation exhausted guest memory");
    this.host.write(rep + Rep.Capacity, grown);
    this.host.write(rep + Rep.RefCount, 0);
    return rep;
  }
  private install(self: number, rep: number): void {
    const previous = this.rep(self);
    this.host.write(self, rep + Rep.Bytes);
    this.dispose(previous);
  }
  /** Gives `self` unshared storage of at least `capacity`, keeping its first `keep` bytes. */
  private reallocate(self: number, capacity: number, keep: number): void {
    const rep = this.create(capacity, this.field(self, Rep.Capacity));
    if (keep)
      this.host.writeBytes(rep + Rep.Bytes, this.host.readBytes(this.host.read(self), keep));
    this.install(self, rep);
  }
  /** _Rep::_M_grab: the data of a shared copy, or of a private clone when the source is leaked. */
  private grab(data: number): number {
    const rep = data - Rep.Bytes;
    const count = this.host.read(rep + Rep.RefCount) | 0;
    if (count >= 0) {
      if (rep !== this.emptyRep) this.host.write(rep + Rep.RefCount, count + 1);
      return data;
    }
    const length = this.host.read(rep + Rep.Length);
    const clone = this.create(length, this.host.read(rep + Rep.Capacity));
    if (length) this.host.writeBytes(clone + Rep.Bytes, this.host.readBytes(data, length));
    this.setRepLength(clone, length);
    return clone + Rep.Bytes;
  }
  /** Returns the string, or the unwinding result of std::length_error. */
  assign(self: number, text: number, length: number): unknown {
    if (length > MAX_SIZE) return this.host.lengthError("basic_string::assign");
    const bytes = this.host.readBytes(text, length);
    if (length > this.field(self, Rep.Capacity) || this.shared(self))
      this.reallocate(self, length, 0);
    this.host.writeBytes(this.host.read(self), bytes);
    this.setLength(self, length);
    return self;
  }
  append(self: number, text: number, length: number): unknown {
    if (!length) return self;
    const size = this.field(self, Rep.Length);
    if (length > MAX_SIZE - size) return this.host.lengthError("basic_string::append");
    const bytes = this.host.readBytes(text, length);
    if (size + length > this.field(self, Rep.Capacity) || this.shared(self))
      this.reallocate(self, size + length, size);
    this.host.writeBytes(this.host.read(self) + size, bytes);
    this.setLength(self, size + length);
    return self;
  }
  /** basic_string(const char*): the one place a fresh string takes characters from a C string. */
  construct(self: number, text: number): number {
    const bytes = this.host.readCString(text);
    if (!bytes.length) {
      this.host.write(self, this.emptyRep + Rep.Bytes);
      return self;
    }
    const rep = this.create(bytes.length, 0);
    this.host.writeBytes(rep + Rep.Bytes, bytes);
    this.setRepLength(rep, bytes.length);
    this.host.write(self, rep + Rep.Bytes);
    return self;
  }
  copyConstruct(self: number, source: number): number {
    this.host.write(self, this.grab(this.host.read(source)));
    return self;
  }
  assignString(self: number, source: number): number {
    if (this.rep(self) !== this.rep(source)) {
      const data = this.grab(this.host.read(source));
      const previous = this.rep(self);
      this.host.write(self, data);
      this.dispose(previous);
    }
    return self;
  }
  reserve(self: number, requested: number): unknown {
    const length = this.field(self, Rep.Length);
    if (requested === this.field(self, Rep.Capacity) && !this.shared(self)) return undefined;
    const capacity = Math.max(requested, length);
    if (capacity > MAX_SIZE) return this.host.lengthError("basic_string::_S_create");
    this.reallocate(self, capacity, length);
    this.setLength(self, length);
    return undefined;
  }
  /** Replaces `removed` bytes at `position` with room for `added` bytes, keeping the tail. */
  mutate(self: number, position: number, removed: number, added: number): unknown {
    const size = this.field(self, Rep.Length);
    const resized = (size + added - removed) >>> 0;
    const tail = (size - position - removed) >>> 0;
    if (resized > MAX_SIZE) return this.host.lengthError("basic_string::_S_create");
    const data = this.host.read(self);
    if (resized > this.field(self, Rep.Capacity) || this.shared(self)) {
      const rep = this.create(resized, this.field(self, Rep.Capacity));
      if (position) this.host.writeBytes(rep + Rep.Bytes, this.host.readBytes(data, position));
      if (tail)
        this.host.writeBytes(
          rep + Rep.Bytes + position + added,
          this.host.readBytes(data + position + removed, tail),
        );
      this.install(self, rep);
    } else if (tail && removed !== added) {
      this.host.writeBytes(
        data + position + added,
        this.host.readBytes(data + position + removed, tail).slice(),
      );
    }
    this.setLength(self, resized);
    return undefined;
  }
  /** std::string::compare(const char*): bytes first, then the length difference. */
  compare(self: number, text: number): number {
    const mine = this.host.readBytes(this.host.read(self), this.field(self, Rep.Length));
    const theirs = this.host.readCString(text);
    const common = Math.min(mine.length, theirs.length);
    for (let i = 0; i < common; i++) {
      const difference = (mine[i] ?? 0) - (theirs[i] ?? 0);
      if (difference) return difference >>> 0;
    }
    return (mine.length - theirs.length) >>> 0;
  }
  destroyRep(rep: number): void {
    this.host.free(rep);
  }
}

export function gnuStringImports(strings: CowStrings): Imports {
  return {
    __ZNSs6assignEPKcm: (a) => strings.assign(a(Arg.Self), a(Arg.Text), a(Arg.Length)),
    __ZNSs6appendEPKcm: (a) => strings.append(a(Arg.Self), a(Arg.Text), a(Arg.Length)),
    __ZNSs6assignERKSs: (a) => strings.assignString(a(Arg.Self), a(Arg.Text)),
    __ZNSsC1ERKSs: (a) => strings.copyConstruct(a(Arg.Self), a(Arg.Text)),
    __ZNSsC1EPKcRKSaIcE: (a) => strings.construct(a(Arg.Self), a(Arg.Text)),
    __ZNSs7reserveEm: (a) => strings.reserve(a(Arg.Self), a(Arg.Text)),
    __ZNSs9_M_mutateEmmm: (a) =>
      strings.mutate(a(Arg.Self), a(MutateArg.Position), a(MutateArg.Removed), a(MutateArg.Added)),
    __ZNKSs7compareEPKc: (a) => strings.compare(a(Arg.Self), a(Arg.Text)),
    __ZNSs4_Rep10_M_destroyERKSaIcE: (a) => strings.destroyRep(a(Arg.Self)),
  };
}
