import type { GuestMemory, Heap } from "../memory/guest-memory";
import { read32, write32, readCStringBytes } from "../memory/guest-memory";
import type { Diagnostic } from "../ios/package/ipa";
import { sqliteImports, type SqliteHost } from "./imports";
import type { SqliteImports } from "./statements";
import type { SharedDatabases } from "./shared/databases";

/** SQLite for an app, over its memory and its database files. */
export function guestSqlite(
  cpu: GuestMemory,
  heap: Pick<Heap, "alloc" | "free" | "string">,
  databases: SharedDatabases,
  nested: SqliteHost["callGuest"],
  nestedSync: SqliteHost["callGuestSync"],
  diagnostic: Diagnostic,
): SqliteImports {
  return sqliteImports({
    read: (pointer) => read32(cpu, pointer),
    write: (pointer, value) => write32(cpu, pointer, value),
    readBytes: (pointer, length) => cpu.read(pointer, length),
    writeBytes: (pointer, bytes) => cpu.write(pointer, bytes),
    cString: (pointer) => readCStringBytes(cpu, pointer),
    allocate: (bytes) => {
      const pointer = heap.alloc(bytes);
      if (!pointer) throw new Error("Guest heap exhausted in SQLite");
      return pointer;
    },
    free: (pointer) => heap.free(pointer),
    callGuest: (implementation, args) => nested(implementation, args),
    callGuestSync: (implementation, args) => nestedSync(implementation, args),
    databases,
    warn: (message, details) => diagnostic("warn", "sqlite", message, details),
  });
}
