import type { GuestArguments } from "../ios/objc/host";
import { endingBy } from "../ios/threads/timed-wait";
import type { SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";
import type { GuestCopies } from "./guest-copies";
import { int64, uint64 } from "./numbers";
import type { SqliteImports } from "./statements";
import { utf16Length, utf16ToUtf8 } from "./utf16";

const Arg = { First: 0, Second: 1, Third: 2, Fourth: 3 } as const;
const MEMORY_USED = 0;
const INT64_BYTES = 8;
const INT64_PAIR_BYTES = 16;
const LOWER_MASK = 0x20;
const ASCII_UPPER_A = 65;
const ASCII_UPPER_Z = 90;

type Use = (objects: SqliteObjects, a: GuestArguments) => number | bigint;

const engineValue = (ready: () => SqliteObjects, use: Use) => (a: GuestArguments) =>
  use(ready(), a);

function withString<T>(objects: SqliteObjects, pointer: number, use: (copy: number) => T): T {
  const copy = objects.engine.copyString(objects.host.cString(pointer));
  try {
    return use(copy);
  } finally {
    objects.engine.free(copy);
  }
}

function fold(byte: number): number {
  return byte >= ASCII_UPPER_A && byte <= ASCII_UPPER_Z ? byte | LOWER_MASK : byte;
}
function compare(left: Uint8Array, right: Uint8Array, limit = Infinity): number {
  for (let index = 0; index < limit; index++) {
    const a = fold(left[index] ?? 0),
      b = fold(right[index] ?? 0);
    if (a !== b) return a - b;
    if (!a) return 0;
  }
  return 0;
}

/** Objects and configuration SQLite exposes that have nothing to attach to in this port. */
function unavailable(): SqliteImports {
  return {
    _sqlite3_initialize: () => SqliteCode.Ok,
    _sqlite3_shutdown: () => SqliteCode.Ok,
    _sqlite3_os_init: () => SqliteCode.Ok,
    _sqlite3_os_end: () => SqliteCode.Ok,
    _sqlite3_thread_cleanup: () => 0,
    _sqlite3_global_recover: () => SqliteCode.Ok,
    _sqlite3_enable_shared_cache: () => SqliteCode.Ok,
    _sqlite3_memory_alarm: () => SqliteCode.Ok,
    _sqlite3_release_memory: () => 0,
    _sqlite3_test_control: () => SqliteCode.Error,
    _sqlite3_mutex_alloc: () => 0,
    _sqlite3_mutex_free: () => 0,
    _sqlite3_mutex_enter: () => 0,
    _sqlite3_mutex_leave: () => 0,
    _sqlite3_mutex_try: () => SqliteCode.Ok,
    _sqlite3_vfs_find: () => 0,
    _sqlite3_vfs_register: () => SqliteCode.Error,
    _sqlite3_vfs_unregister: () => SqliteCode.Ok,
    _sqlite3_create_module: () => SqliteCode.Error,
    _sqlite3_create_module_v2: () => SqliteCode.Error,
    _sqlite3_declare_vtab: () => SqliteCode.Error,
    _sqlite3_drop_modules: () => SqliteCode.Ok,
  };
}

function statistics(ready: () => SqliteObjects): SqliteImports {
  const soft = { limit: 0n };
  const memory = (objects: SqliteObjects, reset: number, high: boolean) => {
    const { engine } = objects;
    const slots = engine.allocate(INT64_PAIR_BYTES);
    try {
      engine.number("sqlite3_status64", MEMORY_USED, slots, slots + INT64_BYTES, reset);
      const view = new DataView(engine.read(slots, INT64_PAIR_BYTES).buffer);
      return uint64(view.getBigInt64(high ? INT64_BYTES : 0, true));
    } finally {
      engine.free(slots);
    }
  };
  return {
    _sqlite3_memory_used: engineValue(ready, (objects) => memory(objects, 0, false)),
    _sqlite3_memory_highwater: engineValue(ready, (objects, a) =>
      memory(objects, a(Arg.First) | 0, true),
    ),
    _sqlite3_soft_heap_limit: (a) => {
      const previous = soft.limit;
      soft.limit = BigInt(a(Arg.First) | 0);
      return Number(previous);
    },
    _sqlite3_soft_heap_limit64: (a) => {
      const previous = soft.limit;
      soft.limit = int64(a(Arg.First), a(Arg.Second));
      return uint64(previous);
    },
    _sqlite3_status: engineValue(ready, (objects, a) =>
      objects.engine.withPointer((current) =>
        objects.engine.withPointer((high) => {
          const { engine, host } = objects;
          const code = engine.number(
            "sqlite3_status",
            a(Arg.First) | 0,
            current,
            high,
            a(Arg.Fourth) | 0,
          );
          if (a(Arg.Second)) host.write(a(Arg.Second), engine.word(current));
          if (a(Arg.Third)) host.write(a(Arg.Third), engine.word(high));
          return code;
        }),
      ),
    ),
    _sqlite3_randomness: engineValue(ready, (objects, a) => {
      const length = a(Arg.First) | 0;
      if (length <= 0 || !a(Arg.Second)) return 0;
      const scratch = objects.engine.allocate(length);
      try {
        objects.engine.run("sqlite3_randomness", length, scratch);
        objects.host.writeBytes(a(Arg.Second), objects.engine.read(scratch, length));
      } finally {
        objects.engine.free(scratch);
      }
      return 0;
    }),
    _sqlite3_sleep: (a) => {
      const milliseconds = Math.max(0, a(Arg.First) | 0),
        until = performance.now() + milliseconds;
      const poll = () => (performance.now() >= until ? milliseconds : undefined);
      return { wait: endingBy(poll, until) };
    },
  };
}

/** A filename plus the NUL-separated parameters that follow it, as SQLite's URI functions expect. */
function uriBytes(objects: SqliteObjects, pointer: number): Uint8Array {
  const parts: number[] = [];
  for (let offset = pointer; ;) {
    const part = objects.host.cString(offset);
    parts.push(...part, 0);
    offset += part.length + 1;
    if (!part.length) return Uint8Array.from(parts);
  }
}

function uriImports(ready: () => SqliteObjects, copies: GuestCopies): SqliteImports {
  const uri = (
    use: (
      objects: SqliteObjects,
      filename: number,
      key: number,
      a: GuestArguments,
    ) => number | bigint,
  ) =>
    engineValue(ready, (objects, a) => {
      const bytes = uriBytes(objects, a(Arg.First));
      const filename = objects.engine.allocate(bytes.length);
      objects.engine.write(filename, bytes);
      try {
        return withString(objects, a(Arg.Second), (key) => use(objects, filename, key, a));
      } finally {
        objects.engine.free(filename);
      }
    });
  return {
    _sqlite3_uri_parameter: uri((objects, filename, key) => {
      const pointer = objects.engine.number("sqlite3_uri_parameter", filename, key);
      return pointer ? copies.keep(objects.engine.cString(pointer)) : 0;
    }),
    _sqlite3_uri_boolean: uri((objects, filename, key, a) =>
      objects.engine.number("sqlite3_uri_boolean", filename, key, a(Arg.Third) | 0),
    ),
    _sqlite3_uri_int64: uri((objects, filename, key, a) =>
      uint64(
        objects.engine.bigint(
          "sqlite3_uri_int64",
          filename,
          key,
          int64(a(Arg.Third), a(Arg.Fourth)),
        ),
      ),
    ),
  };
}

function text(ready: () => SqliteObjects, copies: GuestCopies): SqliteImports {
  const stringOf = (pointer: number, objects: SqliteObjects) =>
    pointer ? copies.keep(objects.engine.cString(pointer)) : 0;
  const complete = (objects: SqliteObjects, bytes: Uint8Array) => {
    const copy = objects.engine.copyString(bytes);
    try {
      return objects.engine.number("sqlite3_complete", copy);
    } finally {
      objects.engine.free(copy);
    }
  };
  return {
    _sqlite3_sourceid: engineValue(ready, (objects) =>
      stringOf(objects.engine.number("sqlite3_sourceid"), objects),
    ),
    _sqlite3_compileoption_get: engineValue(ready, (objects, a) =>
      stringOf(objects.engine.number("sqlite3_compileoption_get", a(Arg.First) | 0), objects),
    ),
    _sqlite3_compileoption_used: engineValue(ready, (objects, a) =>
      withString(objects, a(Arg.First), (copy) =>
        objects.engine.number("sqlite3_compileoption_used", copy),
      ),
    ),
    _sqlite3_complete: engineValue(ready, (objects, a) =>
      complete(objects, objects.host.cString(a(Arg.First))),
    ),
    _sqlite3_complete16: engineValue(ready, (objects, a) => {
      const length = utf16Length(objects.host, a(Arg.First));
      return complete(objects, utf16ToUtf8(objects.host.readBytes(a(Arg.First), length)));
    }),
    _sqlite3_stricmp: engineValue(ready, (objects, a) =>
      compare(objects.host.cString(a(Arg.First)), objects.host.cString(a(Arg.Second))),
    ),
    _sqlite3_strnicmp: engineValue(ready, (objects, a) =>
      compare(
        objects.host.cString(a(Arg.First)),
        objects.host.cString(a(Arg.Second)),
        a(Arg.Third) | 0,
      ),
    ),
    _sqlite3_overload_function: engineValue(ready, (objects, a) =>
      withString(objects, a(Arg.Second), (name) =>
        objects.engine.number(
          "sqlite3_overload_function",
          objects.connection(a(Arg.First))?.db ?? 0,
          name,
          a(Arg.Third) | 0,
        ),
      ),
    ),
  };
}

/** Process-wide SQLite settings, statistics, string helpers and the objects this port cannot provide. */
export function processExtras(ready: () => SqliteObjects, copies: GuestCopies): SqliteImports {
  return {
    ...unavailable(),
    ...statistics(ready),
    ...text(ready, copies),
    ...uriImports(ready, copies),
  };
}
