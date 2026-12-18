import type { GuestArguments } from "../ios/objc/host";
import { asciiBytes, byteString } from "../ios/libc/byte-string";
import { formatDarwin } from "../ios/libc/format";
import type { SqliteHost } from "./connections";
import { SqliteCode } from "./engine";
import type { SqliteImports } from "./statements";

const Arg = { First: 0, Second: 1, Third: 2, Fourth: 3 } as const;
const WORD = 4;
/** Where a function's variadic arguments start. */
const Variadic = { Printf: 1, Log: 2, Snprintf: 3 } as const;
const DOUBLE_WORDS = 2;
const Config = {
  SingleThread: 1,
  MultiThread: 2,
  Serialized: 3,
  MemoryStatus: 9,
  Log: 16,
  Uri: 17,
  CoveringIndexScan: 20,
  SqlLog: 21,
} as const;
const ACCEPTED_CONFIG: ReadonlySet<number> = new Set(Object.values(Config));
const QUOTE = 0x27;
const DOUBLE_QUOTE = 0x22;
/** One conversion: flags, width, precision, length modifier and the conversion character. */
const CONVERSION = /%([-+ #0]*)(\*|\d+)?(?:\.(\*|\d+))?(hh|h|ll|l|q|j|z|t|L)?([a-zA-Z%])/g;
const DOUBLE_WORD = new Set(["f", "F", "e", "E", "g", "G", "a", "A"]);
const INTEGER = new Set(["d", "i", "u", "o", "x", "X"]);
const LONG = new Set(["ll", "q", "j"]);
const SQL_ESCAPES: ReadonlySet<string> = new Set(["q", "Q", "w"]);

type Words = (index: number) => number;

function escaped(bytes: Uint8Array, quote: number): Uint8Array {
  const out: number[] = [];
  for (const byte of bytes) out.push(...(byte === quote ? [byte, byte] : [byte]));
  return Uint8Array.from(out);
}

/** SQLite's %q, %Q and %w become %s over guest copies of the escaped text. */
function prepare(host: SqliteHost, template: number, words: Words) {
  const temporary: number[] = [];
  const keep = (bytes: Uint8Array) => {
    const pointer = host.allocate(bytes.length + 1);
    host.writeBytes(pointer, bytes);
    host.writeBytes(pointer + bytes.length, new Uint8Array(1));
    temporary.push(pointer);
    return pointer;
  };
  const overrides = new Map<number, number>();
  let index = 0;
  const source = byteString(host.cString(template));
  const rewritten = source.replace(
    CONVERSION,
    (
      spec: string,
      _flags: string,
      width: string | undefined,
      precision: string | undefined,
      length: string | undefined,
      kind: string,
    ) => {
      if (kind === "%") return spec;
      if (width === "*") index++;
      if (precision === "*") index++;
      if (SQL_ESCAPES.has(kind)) {
        const pointer = words(index);
        const text = pointer ? host.cString(pointer) : undefined;
        const bytes =
          kind === "Q"
            ? text
              ? Uint8Array.from([QUOTE, ...escaped(text, QUOTE), QUOTE])
              : asciiBytes("NULL")
            : text
              ? escaped(text, kind === "w" ? DOUBLE_QUOTE : QUOTE)
              : asciiBytes("(NULL)");
        overrides.set(index++, keep(bytes));
        return "%s";
      }
      const wide = DOUBLE_WORD.has(kind) || (INTEGER.has(kind) && LONG.has(length ?? ""));
      index += wide ? DOUBLE_WORDS : 1;
      return spec;
    },
  );
  return {
    template: keep(asciiBytes(rewritten)),
    words: (position: number) => overrides.get(position) ?? words(position),
    release: () => temporary.forEach((pointer) => host.free(pointer)),
  };
}

function render(host: SqliteHost, template: number, words: Words): Uint8Array {
  const memory = {
    read: (address: number, size: number) => host.readBytes(address, size),
    write: (address: number, bytes: Uint8Array) => host.writeBytes(address, bytes),
  };
  const job = prepare(host, template, words);
  try {
    return asciiBytes(formatDarwin(memory, job.template, job.words));
  } finally {
    job.release();
  }
}

/** sqlite3_mprintf, snprintf and log, plus the configuration of the log callback. */
export function printfImports(host: SqliteHost): SqliteImports {
  let logCallback = 0,
    logArgument = 0;
  const list =
    (pointer: number): Words =>
    (index) =>
      host.read(pointer + index * WORD);
  const allocated = (bytes: Uint8Array) => {
    const pointer = host.allocate(bytes.length + 1);
    host.writeBytes(pointer, bytes);
    host.writeBytes(pointer + bytes.length, new Uint8Array(1));
    return pointer;
  };
  const bounded = (size: number, buffer: number, bytes: Uint8Array) => {
    if (size > 0 && buffer) {
      const kept = bytes.subarray(0, size - 1);
      host.writeBytes(buffer, kept);
      host.writeBytes(buffer + kept.length, new Uint8Array(1));
    }
    return buffer;
  };
  return {
    _sqlite3_mprintf: (a) => allocated(render(host, a(Arg.First), (i) => a(Variadic.Printf + i))),
    _sqlite3_vmprintf: (a) => allocated(render(host, a(Arg.First), list(a(Arg.Second)))),
    _sqlite3_snprintf: (a) =>
      bounded(
        a(Arg.First) | 0,
        a(Arg.Second),
        render(host, a(Arg.Third), (i) => a(Variadic.Snprintf + i)),
      ),
    _sqlite3_vsnprintf: (a) =>
      bounded(a(Arg.First) | 0, a(Arg.Second), render(host, a(Arg.Third), list(a(Arg.Fourth)))),
    _sqlite3_config: (a: GuestArguments) => {
      if (a(Arg.First) === Config.Log) {
        logCallback = a(Arg.Second);
        logArgument = a(Arg.Third);
        return SqliteCode.Ok;
      }
      return ACCEPTED_CONFIG.has(a(Arg.First)) ? SqliteCode.Ok : SqliteCode.Error;
    },
    _sqlite3_log: async (a) => {
      if (!logCallback) return 0;
      const message = allocated(render(host, a(Arg.Second), (i) => a(Variadic.Log + i)));
      try {
        await host.callGuest(logCallback, [logArgument, a(Arg.First), message]);
      } finally {
        host.free(message);
      }
      return 0;
    },
  };
}
