import type { GuestArguments } from "../ios/objc/host";
import { settle } from "./busy";
import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";
import { InUse } from "./in-use";
import type { SqliteImports } from "./statements";

const Arg = { First: 0, Second: 1, Third: 2, Fourth: 3 } as const;

interface Backup {
  /** The engine's sqlite3_backup. */
  readonly backup: number;
  readonly source: Connection;
  readonly destination: Connection;
  readonly uses: InUse;
}
/** The online backup API. */
export function backupImports(ready: () => SqliteObjects): SqliteImports {
  const backups = new Map<number, Backup>();
  const init = (a: GuestArguments): number => {
    const objects = ready(),
      { host, engine } = objects;
    const destination = objects.connection(a(Arg.First)),
      source = objects.connection(a(Arg.Third));
    if (!destination || !source) return 0;
    const [to, from] = [a(Arg.Second), a(Arg.Fourth)].map((name) =>
      engine.copyString(host.cString(name)),
    );
    const backup = engine.number(
      "sqlite3_backup_init",
      destination.db,
      to ?? 0,
      source.db,
      from ?? 0,
    );
    for (const name of [to, from]) engine.free(name ?? 0);
    if (!backup) return 0;
    const handle = host.allocate(1);
    source.running++;
    backups.set(handle, { backup, source, destination, uses: new InUse() });
    return handle;
  };
  const count = (name: string) => (a: GuestArguments) => {
    const known = backups.get(a(Arg.First));
    return known ? ready().engine.number(name, known.backup) : 0;
  };
  return {
    _sqlite3_backup_init: init,
    _sqlite3_backup_step: (a) => {
      const objects = ready(),
        known = backups.get(a(Arg.First)),
        pages = a(Arg.Second) | 0;
      if (!known) return SqliteCode.Misuse;
      const { backup, source, destination: connection, uses } = known,
        attempt = () => objects.engine.number("sqlite3_backup_step", backup, pages),
        code = settle(objects, { connection, source, uses, attempt });
      return typeof code === "number" ? objects.saved(code) : code;
    },
    _sqlite3_backup_pagecount: count("sqlite3_backup_pagecount"),
    _sqlite3_backup_remaining: count("sqlite3_backup_remaining"),
    _sqlite3_backup_finish: (a) => {
      const objects = ready(),
        handle = a(Arg.First),
        known = backups.get(handle);
      if (!known) return SqliteCode.Ok;
      backups.delete(handle);
      objects.host.free(handle);
      const finish = (): number | Promise<number> => {
        const code = objects.engine.number("sqlite3_backup_finish", known.backup),
          released = objects.release(known.source),
          saved = objects.saved(code);
        return typeof released === "number"
          ? saved
          : Promise.all([released, saved]).then(() => code);
      };
      return known.uses.after(finish) ?? SqliteCode.Ok;
    },
  };
}
