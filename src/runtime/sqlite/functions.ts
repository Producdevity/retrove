import type { GuestArguments } from "../ios/objc/host";
import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";
import { guestWideString, withGuestWords } from "./guest-scope";
import type { SqliteImports } from "./statements";
import type { Implementation, Trampolines } from "./trampoline";
import { utf16Length, utf16ToUtf8 } from "./utf16";
import type { AggregateContexts } from "./values";

export const Arg = {
  First: 0,
  Second: 1,
  Third: 2,
  Fourth: 3,
  Fifth: 4,
  Sixth: 5,
  Seventh: 6,
  Eighth: 7,
  Ninth: 8,
} as const;
const ENCODING_MASK = 7;
const WORD = 4;
const TEXT = new TextDecoder();

export interface CallbackServices {
  readonly ready: () => SqliteObjects;
  readonly trampolines: () => Trampolines;
  readonly aggregates: AggregateContexts;
}
/** A destructor the guest left has nothing to answer. */
export const leaveDestructor: Implementation = () => undefined;
interface Target {
  readonly objects: SqliteObjects;
  readonly connection: Connection;
  readonly name: Uint8Array;
  readonly table: Trampolines;
}

/** The guest bytes of a name argument: UTF-8 C string or, for the 16 variants, UTF-16. */
function nameOf(objects: SqliteObjects, pointer: number, wide: boolean): Uint8Array {
  if (!wide) return objects.host.cString(pointer);
  return utf16ToUtf8(objects.host.readBytes(pointer, utf16Length(objects.host, pointer)));
}

function target(services: CallbackServices, a: GuestArguments, wide: boolean): Target | undefined {
  const objects = services.ready();
  const connection = objects.connection(a(Arg.First));
  if (!connection) return undefined;
  const name = nameOf(objects, a(Arg.Second), wide);
  return { objects, connection, name, table: services.trampolines() };
}

/** Registers with the engine, keeping the trampolines on success and releasing them on failure. */
function register(
  { objects, name, table }: Target,
  key: string,
  slots: readonly number[],
  call: (name: number) => number,
): number {
  const copy = objects.engine.copyString(name);
  try {
    const code = call(copy);
    if (code === SqliteCode.Ok) table.replace(key, slots);
    else for (const slot of slots) table.release(slot);
    return code;
  } finally {
    objects.engine.free(copy);
  }
}

function createFunction(
  services: CallbackServices,
  a: GuestArguments,
  wide: boolean,
  withDestroy: boolean,
): number {
  const found = target(services, a, wide);
  if (!found) return SqliteCode.Misuse;
  const { objects, connection, table, name } = found;
  const { host, engine } = objects;
  const [xFunc, xStep, xFinal] = [a(Arg.Sixth), a(Arg.Seventh), a(Arg.Eighth)];
  const xDestroy = withDestroy ? a(Arg.Ninth) : 0;
  const argument = a(Arg.Third) | 0;
  const slots: number[] = [];
  const fail = (context: number): void =>
    engine.run("sqlite3_result_error_code", context, SqliteCode.Abort);
  const slot = (
    guest: number,
    signature: string,
    run: (...args: number[]) => void,
    leave: (...args: number[]) => void = fail,
  ) => {
    if (!guest) return 0;
    const without =
      (call: (...args: number[]) => void): Implementation =>
      (...args) => {
        call(...args.map(Number));
        return undefined;
      };
    const index = table.install(signature, without(run), without(leave));
    slots.push(index);
    return index;
  };
  const values = (guest: number) => (context: number, count: number, argv: number) => {
    const pointers = Array.from({ length: count }, (_, i) => engine.word(argv + i * WORD));
    withGuestWords(objects, pointers, (array) =>
      host.callGuestSync(guest, [context, count, array]),
    );
  };
  const functionSlot = slot(xFunc, "iii>", values(xFunc));
  const stepSlot = slot(xStep, "iii>", values(xStep));
  const finish = (context: number): void => services.aggregates.finish(context);
  const end = (context: number): void => {
    host.callGuestSync(xFinal, [context]);
    finish(context);
  };
  const finalSlot = slot(xFinal, "i>", end, (context) => {
    finish(context);
    fail(context);
  });
  const destroy = (pointer: number): void => void host.callGuestSync(xDestroy, [pointer]);
  const destroySlot = slot(xDestroy, "i>", destroy, () => undefined);
  const key = `function:${connection.db}:${TEXT.decode(name)}:${argument}:${a(Arg.Fourth) & ENCODING_MASK}`;
  return register(found, key, slots, (copy) =>
    engine.number(
      "sqlite3_create_function_v2",
      connection.db,
      copy,
      argument,
      a(Arg.Fourth),
      a(Arg.Fifth),
      functionSlot,
      stepSlot,
      finalSlot,
      destroySlot,
    ),
  );
}

function createCollation(
  services: CallbackServices,
  a: GuestArguments,
  wide: boolean,
  withDestroy: boolean,
): number {
  const found = target(services, a, wide);
  if (!found) return SqliteCode.Misuse;
  const { objects, connection, table, name } = found;
  const { host, engine } = objects;
  const compare = a(Arg.Fifth),
    destroy = withDestroy ? a(Arg.Sixth) : 0;
  const compareSlot = compare
    ? table.install(
        "iiiii>i",
        (argument, firstLength, first, secondLength, second) => {
          const strings = [
            objects.guestString(engine.read(Number(first), Number(firstLength))),
            objects.guestString(engine.read(Number(second), Number(secondLength))),
          ];
          try {
            const args = [
              Number(argument),
              Number(firstLength),
              strings[0],
              Number(secondLength),
              strings[1],
            ];
            return (
              host.callGuestSync(
                compare,
                args.map((value) => value ?? 0),
              ) | 0
            );
          } finally {
            for (const pointer of strings) host.free(pointer);
          }
        },
        () => {
          engine.run("sqlite3_interrupt", connection.db);
          objects.refuseCommit(connection);
          return 0;
        },
      )
    : 0;
  const destroySlot = destroy
    ? table.install(
        "i>",
        (pointer) => {
          host.callGuestSync(destroy, [Number(pointer)]);
          return undefined;
        },
        leaveDestructor,
      )
    : 0;
  const key = `collation:${connection.db}:${TEXT.decode(name).toUpperCase()}`;
  return register(found, key, [compareSlot, destroySlot].filter(Boolean), (copy) =>
    engine.number(
      "sqlite3_create_collation_v2",
      connection.db,
      copy,
      a(Arg.Third),
      a(Arg.Fourth),
      compareSlot,
      destroySlot,
    ),
  );
}

function collationNeeded(services: CallbackServices, a: GuestArguments, wide: boolean): number {
  const objects = services.ready(),
    { host, engine } = objects;
  const connection = objects.connection(a(Arg.First));
  if (!connection) return SqliteCode.Misuse;
  const callback = a(Arg.Third),
    table = services.trampolines();
  const slot = callback
    ? table.install(
        "iiii>",
        (argument, db, encoding, name) => {
          const owner = objects.byDatabase(Number(db));
          const bytes = engine.cString(Number(name));
          const text = wide ? guestWideString(objects, bytes) : objects.guestString(bytes);
          try {
            host.callGuestSync(callback, [
              Number(argument),
              owner?.handle ?? 0,
              Number(encoding),
              text,
            ]);
          } finally {
            host.free(text);
          }
          return undefined;
        },
        () => undefined,
      )
    : 0;
  const code = engine.number("sqlite3_collation_needed", connection.db, a(Arg.Second), slot);
  table.replace(`needed:${connection.db}`, slot ? [slot] : []);
  return code;
}

/** sqlite3_create_function* and sqlite3_create_collation*: guest callbacks run through table trampolines. */
export function functionImports(services: CallbackServices): SqliteImports {
  return {
    _sqlite3_create_function: (a) => createFunction(services, a, false, false),
    _sqlite3_create_function_v2: (a) => createFunction(services, a, false, true),
    _sqlite3_create_function16: (a) => createFunction(services, a, true, false),
    _sqlite3_create_collation: (a) => createCollation(services, a, false, false),
    _sqlite3_create_collation_v2: (a) => createCollation(services, a, false, true),
    _sqlite3_create_collation16: (a) => createCollation(services, a, true, false),
    _sqlite3_collation_needed: (a) => collationNeeded(services, a, false),
    _sqlite3_collation_needed16: (a) => collationNeeded(services, a, true),
  };
}
