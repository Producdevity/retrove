import type { GuestArguments } from "../ios/objc/host";
import { settle } from "./busy";
import type { SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";
import { pragma } from "./pragma";
import type { SqliteImports } from "./statements";

const Arg = { First: 0, Second: 1, Third: 2, Fourth: 3, Fifth: 4 } as const;
/** SQLITE_CHECKPOINT_PASSIVE and those after it. */
const MODES = ["PASSIVE", "FULL", "RESTART", "TRUNCATE"];
/** `PRAGMA wal_checkpoint` tells whether it was busy, the pages of the log and those it copied. */
const COLUMNS = 3;
const NO_LOG = 0xffff_ffff;
const DECODER = new TextDecoder();

/** The functions about write-ahead logs, which the module offers as PRAGMAs only. */
export function logImports(ready: () => SqliteObjects): SqliteImports {
  const checkpoint = (a: GuestArguments, mode: number): number | Promise<number> => {
    const objects = ready(),
      { host } = objects,
      connection = objects.connection(a(Arg.First)),
      name = a(Arg.Second) ? DECODER.decode(host.cString(a(Arg.Second))) : "",
      kind = MODES[mode];
    if (!connection || !kind) return SqliteCode.Misuse;
    const outputs = [a(Arg.Fourth), a(Arg.Fifth)];
    const attempt = (): number => {
      const schema = name && `"${name.replaceAll('"', '""')}".`,
        { code, row } = pragma(objects, connection, `${schema}wal_checkpoint(${kind})`, COLUMNS),
        [busy = 0, pages = NO_LOG, copied = NO_LOG] = row;
      if (mode)
        for (const [index, value] of [pages, copied].entries())
          if (outputs[index]) host.write(outputs[index], value >>> 0);
      return code === SqliteCode.Ok && busy ? SqliteCode.Busy : code;
    };
    return settle(objects, { connection, attempt });
  };
  return {
    _sqlite3_wal_autocheckpoint: (a) => {
      const objects = ready(),
        connection = objects.connection(a(Arg.First));
      if (!connection) return SqliteCode.Misuse;
      return pragma(objects, connection, `wal_autocheckpoint=${a(Arg.Second) | 0}`, 1).code;
    },
    _sqlite3_wal_checkpoint: (a) => checkpoint((index) => (index < Arg.Third ? a(index) : 0), 0),
    _sqlite3_wal_checkpoint_v2: (a) => checkpoint(a, a(Arg.Third)),
  };
}
