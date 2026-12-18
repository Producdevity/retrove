import type { GuestArguments } from "../ios/objc/host";
import type { SqliteObjects } from "./connections";
import { TRANSIENT, type SqliteEngine } from "./engine";
import type { GuestCopies } from "./guest-copies";
import { doubleBits, doubleFrom, int64, uint64 } from "./numbers";
import type { SqliteImports } from "./statements";
import { encodeUtf16, utf16Length, utf16ToUtf8 } from "./utf16";

const Arg = { First: 0, Second: 1, Third: 2, Fourth: 3, Fifth: 4, Sixth: 5 } as const;
/** SQLite fundamental datatypes. */
export const ValueType = { Integer: 1, Float: 2, Text: 3, Blob: 4, Null: 5 } as const;
const Encoding = { Utf8: 1, Utf16Little: 2, Utf16Big: 3, Utf16: 4 } as const;
const STATIC_DESTRUCTOR = 0;
const TRANSIENT_DESTRUCTOR = 0xffffffff;
const AGGREGATE_SLOT = 4;
const UNIT_BYTES = 2;
const MAX_LENGTH = 0x7fffffff;

export type SqlValue =
  | { readonly type: typeof ValueType.Integer; readonly integer: bigint }
  | { readonly type: typeof ValueType.Float; readonly real: number }
  | { readonly type: typeof ValueType.Text | typeof ValueType.Blob; readonly bytes: Uint8Array }
  | { readonly type: typeof ValueType.Null };

/** The engine's `sqlite3_value*` as plain data. */
export function readValue(engine: SqliteEngine, value: number): SqlValue {
  const type = engine.number("sqlite3_value_type", value);
  if (type === ValueType.Integer)
    return { type, integer: engine.bigint("sqlite3_value_int64", value) };
  if (type === ValueType.Float) return { type, real: engine.number("sqlite3_value_double", value) };
  if (type !== ValueType.Text && type !== ValueType.Blob) return { type: ValueType.Null };
  const pointer = engine.number(
    type === ValueType.Text ? "sqlite3_value_text" : "sqlite3_value_blob",
    value,
  );
  const length = engine.number("sqlite3_value_bytes", value);
  return { type, bytes: pointer ? engine.read(pointer, length) : new Uint8Array() };
}

/** Per-context guest memory for aggregate functions, released when the aggregate finishes. */
export class AggregateContexts {
  readonly #memory = new Map<number, number>();
  constructor(private readonly objects: () => SqliteObjects) {}
  /** SQLite allocates a slot so it can tell when the aggregate has finished; the guest block hangs off it. */
  get(context: number, bytes: number): number {
    const { engine, host } = this.objects();
    if (bytes <= 0) {
      const slot = engine.number("sqlite3_aggregate_context", context, 0);
      return slot ? (this.#memory.get(slot) ?? 0) : 0;
    }
    const slot = engine.number("sqlite3_aggregate_context", context, AGGREGATE_SLOT);
    if (!slot) return 0;
    let block = this.#memory.get(slot);
    if (!block) {
      block = host.allocate(bytes);
      host.writeBytes(block, new Uint8Array(bytes));
      this.#memory.set(slot, block);
    }
    return block;
  }
  finish(context: number): void {
    const { engine, host } = this.objects();
    const slot = engine.number("sqlite3_aggregate_context", context, 0);
    const block = this.#memory.get(slot);
    if (block) host.free(block);
    this.#memory.delete(slot);
  }
}

/** sqlite3_value_* and sqlite3_result_*: engine value and context pointers are opaque handles to the guest. */
export function valueImports(
  ready: () => SqliteObjects,
  copies: GuestCopies,
  aggregates: AggregateContexts,
): SqliteImports {
  const value =
    (use: (engine: SqliteEngine, pointer: number, a: GuestArguments) => number | bigint) =>
    (a: GuestArguments) =>
      use(ready().engine, a(Arg.First), a);
  const integer = (name: string) => value((engine, pointer) => engine.number(name, pointer));
  const text = (name: "sqlite3_value_text" | "sqlite3_value_blob") =>
    value((engine, pointer) => {
      const data = engine.number(name, pointer);
      const length = engine.number("sqlite3_value_bytes", pointer);
      if (!data || (name === "sqlite3_value_blob" && !length)) return 0;
      return copies.keep(engine.read(data, length));
    });
  const wide = (bigEndian: boolean) =>
    value((engine, pointer) => {
      const data = engine.number("sqlite3_value_text", pointer);
      if (!data) return 0;
      const units = encodeUtf16(
        new TextDecoder().decode(engine.read(data, engine.number("sqlite3_value_bytes", pointer))),
      );
      return copies.keep(bigEndian ? swap(units) : units, UNIT_BYTES);
    });
  const text16Length = value((engine, pointer) => {
    const data = engine.number("sqlite3_value_text", pointer);
    if (!data) return 0;
    const bytes = engine.read(data, engine.number("sqlite3_value_bytes", pointer));
    return encodeUtf16(new TextDecoder().decode(bytes)).length;
  });
  return {
    _sqlite3_value_type: integer("sqlite3_value_type"),
    _sqlite3_value_numeric_type: integer("sqlite3_value_numeric_type"),
    _sqlite3_value_int: integer("sqlite3_value_int"),
    _sqlite3_value_bytes: integer("sqlite3_value_bytes"),
    _sqlite3_value_int64: value((engine, pointer) =>
      uint64(engine.bigint("sqlite3_value_int64", pointer)),
    ),
    _sqlite3_value_double: value((engine, pointer) =>
      doubleBits(engine.number("sqlite3_value_double", pointer)),
    ),
    _sqlite3_value_text: text("sqlite3_value_text"),
    _sqlite3_value_blob: text("sqlite3_value_blob"),
    _sqlite3_value_text16: wide(false),
    _sqlite3_value_text16le: wide(false),
    _sqlite3_value_text16be: wide(true),
    _sqlite3_value_bytes16: text16Length,
    ...resultImports(ready, aggregates),
  };
}

function swap(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let index = 0; index + 1 < bytes.length; index += UNIT_BYTES) {
    out[index] = bytes[index + 1] ?? 0;
    out[index + 1] = bytes[index] ?? 0;
  }
  return out;
}

/** Applies a guest destructor once SQLite has its own copy of the data. */
function release(objects: SqliteObjects, destructor: number, pointer: number): void {
  const function_ = destructor >>> 0;
  if (function_ !== STATIC_DESTRUCTOR && function_ !== TRANSIENT_DESTRUCTOR)
    objects.host.callGuestSync(function_, [pointer]);
}

type ResultBuffer = "sqlite3_result_text" | "sqlite3_result_blob";

/** Hands `bytes` to a sqlite3_result_text/blob export as a transient copy. */
function resultBytes(
  engine: SqliteEngine,
  name: ResultBuffer,
  context: number,
  bytes: Uint8Array,
): void {
  const copy = engine.allocate(bytes.length);
  engine.write(copy, bytes);
  engine.run(name, context, copy, bytes.length, TRANSIENT);
  engine.free(copy);
}

/** Sets a context's result from a plain value; shared by sqlite3_result_value. */
export function setResult(engine: SqliteEngine, context: number, value: SqlValue): void {
  if (value.type === ValueType.Integer) engine.run("sqlite3_result_int64", context, value.integer);
  else if (value.type === ValueType.Float) engine.run("sqlite3_result_double", context, value.real);
  else if (value.type === ValueType.Text)
    resultBytes(engine, "sqlite3_result_text", context, value.bytes);
  else if (value.type === ValueType.Blob)
    resultBytes(engine, "sqlite3_result_blob", context, value.bytes);
  else engine.run("sqlite3_result_null", context);
}

type ResultUse = (objects: SqliteObjects, context: number, a: GuestArguments) => void;
const result =
  (ready: () => SqliteObjects, use: ResultUse) =>
  (a: GuestArguments): number => {
    use(ready(), a(Arg.First), a);
    return 0;
  };
const guestBytes = (objects: SqliteObjects, pointer: number, length: number, text: boolean) =>
  length < 0 && text
    ? objects.host.cString(pointer)
    : objects.host.readBytes(pointer, Math.max(0, length));

function resultImports(ready: () => SqliteObjects, aggregates: AggregateContexts): SqliteImports {
  return {
    ...resultBuffers(ready),
    ...resultScalars(ready),
    ...resultErrors(ready),
    _sqlite3_aggregate_context: (a) => aggregates.get(a(Arg.First), a(Arg.Second) | 0),
    _sqlite3_user_data: (a) => ready().engine.number("sqlite3_user_data", a(Arg.First)),
    _sqlite3_context_db_handle: (a) => {
      const objects = ready();
      const db = objects.engine.number("sqlite3_context_db_handle", a(Arg.First));
      return objects.byDatabase(db)?.handle ?? 0;
    },
  };
}

function resultBuffers(ready: () => SqliteObjects): SqliteImports {
  const buffer = (name: ResultBuffer) =>
    result(ready, (objects, context, a) => {
      const pointer = a(Arg.Second);
      if (!pointer) return objects.engine.run("sqlite3_result_null", context);
      const bytes = guestBytes(objects, pointer, a(Arg.Third) | 0, name === "sqlite3_result_text");
      resultBytes(objects.engine, name, context, bytes);
      release(objects, a(Arg.Fourth), pointer);
    });
  const wide64 = (name: ResultBuffer) =>
    result(ready, (objects, context, a) => {
      const pointer = a(Arg.Second);
      if (!pointer) return objects.engine.run("sqlite3_result_null", context);
      if (a(Arg.Fourth) || a(Arg.Third) >>> 0 > MAX_LENGTH)
        return objects.engine.run("sqlite3_result_error_toobig", context);
      let bytes = guestBytes(objects, pointer, a(Arg.Third), name === "sqlite3_result_text");
      const encoding = name === "sqlite3_result_text" ? a(Arg.Sixth) : Encoding.Utf8;
      if (encoding !== Encoding.Utf8) bytes = utf16ToUtf8(bytes, encoding === Encoding.Utf16Big);
      resultBytes(objects.engine, name, context, bytes);
      release(objects, a(Arg.Fifth), pointer);
    });
  const text16 = (bigEndian: boolean) =>
    result(ready, (objects, context, a) => {
      const pointer = a(Arg.Second);
      if (!pointer) return objects.engine.run("sqlite3_result_null", context);
      const length = a(Arg.Third) | 0;
      const bytes = objects.host.readBytes(
        pointer,
        length < 0 ? utf16Length(objects.host, pointer) : length,
      );
      resultBytes(objects.engine, "sqlite3_result_text", context, utf16ToUtf8(bytes, bigEndian));
      release(objects, a(Arg.Fourth), pointer);
    });
  return {
    _sqlite3_result_text: buffer("sqlite3_result_text"),
    _sqlite3_result_blob: buffer("sqlite3_result_blob"),
    _sqlite3_result_text64: wide64("sqlite3_result_text"),
    _sqlite3_result_blob64: wide64("sqlite3_result_blob"),
    _sqlite3_result_text16: text16(false),
    _sqlite3_result_text16le: text16(false),
    _sqlite3_result_text16be: text16(true),
  };
}

function resultScalars(ready: () => SqliteObjects): SqliteImports {
  const plain = (use: ResultUse) => result(ready, use);
  const signal = (name: string) => plain((o, c) => o.engine.run(name, c));
  const integer = (name: string) => plain((o, c, a) => o.engine.run(name, c, a(Arg.Second) | 0));
  return {
    _sqlite3_result_int: integer("sqlite3_result_int"),
    _sqlite3_result_zeroblob: integer("sqlite3_result_zeroblob"),
    _sqlite3_result_error_code: integer("sqlite3_result_error_code"),
    _sqlite3_result_null: signal("sqlite3_result_null"),
    _sqlite3_result_error_nomem: signal("sqlite3_result_error_nomem"),
    _sqlite3_result_error_toobig: signal("sqlite3_result_error_toobig"),
    _sqlite3_result_int64: plain((o, c, a) =>
      o.engine.run("sqlite3_result_int64", c, int64(a(Arg.Second), a(Arg.Third))),
    ),
    _sqlite3_result_double: plain((o, c, a) =>
      o.engine.run("sqlite3_result_double", c, doubleFrom(a(Arg.Second), a(Arg.Third))),
    ),
    _sqlite3_result_value: plain((o, c, a) =>
      setResult(o.engine, c, readValue(o.engine, a(Arg.Second))),
    ),
  };
}

function resultErrors(ready: () => SqliteObjects): SqliteImports {
  const report = (objects: SqliteObjects, context: number, bytes: Uint8Array) => {
    const copy = objects.engine.copyString(bytes);
    objects.engine.run("sqlite3_result_error", context, copy, bytes.length);
    objects.engine.free(copy);
  };
  return {
    _sqlite3_result_error: result(ready, (o, c, a) =>
      report(o, c, guestBytes(o, a(Arg.Second), a(Arg.Third) | 0, true)),
    ),
    _sqlite3_result_error16: result(ready, (o, c, a) => {
      const pointer = a(Arg.Second),
        length = a(Arg.Third) | 0;
      const raw = o.host.readBytes(pointer, length < 0 ? utf16Length(o.host, pointer) : length);
      report(o, c, utf16ToUtf8(raw));
    }),
  };
}
