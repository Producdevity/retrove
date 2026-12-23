import { Arg, leaveDestructor, type CallbackServices } from "./functions";
import type { SqliteImports } from "./statements";

/** sqlite3_set_auxdata and sqlite3_get_auxdata; the guest destructor runs through a cached trampoline. */
export function auxdataImports(services: CallbackServices): SqliteImports {
  const destructors = new Map<number, number>();
  const destructor = (address: number) => {
    if (!address) return 0;
    let slot = destructors.get(address);
    if (slot === undefined) {
      const { host } = services.ready();
      const destroy = (data: number | bigint): undefined => {
        host.callGuestSync(address, [Number(data)]);
      };
      slot = services.trampolines().install("i>", destroy, leaveDestructor);
      destructors.set(address, slot);
    }
    return slot;
  };
  return {
    _sqlite3_set_auxdata: (a) => {
      const { engine } = services.ready();
      engine.run(
        "sqlite3_set_auxdata",
        a(Arg.First),
        a(Arg.Second) | 0,
        a(Arg.Third),
        destructor(a(Arg.Fourth)),
      );
      return 0;
    },
    _sqlite3_get_auxdata: (a) =>
      services.ready().engine.number("sqlite3_get_auxdata", a(Arg.First), a(Arg.Second) | 0),
  };
}
