import type { GuestArguments } from "../ios/objc/host";
import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode, type SqliteEngine } from "./engine";
import type { SqliteImports } from "./statements";

const Arg = { First: 0, Second: 1, Third: 2, Fourth: 3 } as const;
const MAIN = "main";
const PAGE_SIZE_OFFSET = 16;
const LARGE_PAGE_MARKER = 1;
const LARGE_PAGE_SIZE = 65_536;
const BYTE_BITS = 8;
const DEFAULT_PAGE_SIZE = 4096;

interface Backup {
  readonly handle: number;
  readonly source: Connection;
  readonly destination: Connection;
  pages: number;
  remaining: number;
}

function pageSize(image: Uint8Array): number {
  const size = ((image[PAGE_SIZE_OFFSET] ?? 0) << BYTE_BITS) | (image[PAGE_SIZE_OFFSET + 1] ?? 0);
  return size === LARGE_PAGE_MARKER ? LARGE_PAGE_SIZE : size || DEFAULT_PAGE_SIZE;
}

function fail(engine: SqliteEngine, connection: Connection, message: string): void {
  const copy = engine.copyString(new TextEncoder().encode(message));
  engine.run("sqlite3_set_errmsg", connection.db, SqliteCode.Error, copy);
  engine.free(copy);
}

/** The online backup API, copying the whole main database in the first step. */
export function backupImports(ready: () => SqliteObjects): SqliteImports {
  const backups = new Map<number, Backup>();
  const init = (a: GuestArguments): number => {
    const objects = ready(),
      { host, engine } = objects;
    const destination = objects.connection(a(Arg.First)),
      source = objects.connection(a(Arg.Third));
    if (!destination || !source) return 0;
    const names = [a(Arg.Second), a(Arg.Fourth)].map((pointer) =>
      new TextDecoder().decode(host.cString(pointer)),
    );
    const unknown = names.find((name) => name !== MAIN);
    if (unknown !== undefined || source === destination) {
      fail(
        engine,
        destination,
        unknown === undefined
          ? "source and destination must be distinct"
          : `unknown database ${unknown}`,
      );
      return 0;
    }
    const handle = host.allocate(1);
    backups.set(handle, { handle, source, destination, pages: 0, remaining: 0 });
    return handle;
  };
  const step = async (a: GuestArguments): Promise<number> => {
    const backup = backups.get(a(Arg.First));
    if (!backup) return SqliteCode.Misuse;
    const objects = ready(),
      { engine } = objects;
    const image = engine.save(backup.source.db);
    const code = image.length ? engine.load(backup.destination.db, image, false) : SqliteCode.Ok;
    if (code !== SqliteCode.Ok) return code;
    backup.pages = image.length / pageSize(image) || 0;
    backup.remaining = 0;
    backup.destination.savedChanges = -1;
    await objects.persist(backup.destination);
    return SqliteCode.Done;
  };
  return {
    _sqlite3_backup_init: init,
    _sqlite3_backup_step: step,
    _sqlite3_backup_pagecount: (a) => backups.get(a(Arg.First))?.pages ?? 0,
    _sqlite3_backup_remaining: (a) => backups.get(a(Arg.First))?.remaining ?? 0,
    _sqlite3_backup_finish: (a) => {
      const backup = backups.get(a(Arg.First));
      if (backup) {
        backups.delete(backup.handle);
        ready().host.free(backup.handle);
      }
      return SqliteCode.Ok;
    },
  };
}
