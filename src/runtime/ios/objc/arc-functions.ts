import type { ObjcCore } from "./core";
import type { GuestArguments } from "./host";
import type { GuestFunctions } from "./runtime-functions";

/** The ARC entry points compiled code calls for weak and strong variables and block returns. */
export function arcFunctions({ memory, ownership, late }: ObjcCore): GuestFunctions {
  const { weak } = ownership;
  const loadRetained = (location: number): number => {
    const object = weak.load(location);
    return object ? ownership.retain(object) : 0;
  };
  const copyWeak = (to: number, from: number): void => {
    weak.store(to, weak.load(from));
  };
  return {
    _objc_storeWeak: (a: GuestArguments) => weak.store(a(0), a(1)),
    _objc_initWeak: (a: GuestArguments) => weak.store(a(0), a(1)),
    _objc_destroyWeak: (a: GuestArguments) => weak.unregister(a(0)),
    _objc_loadWeakRetained: (a: GuestArguments) => loadRetained(a(0)),
    _objc_loadWeak: (a: GuestArguments) => {
      const object = loadRetained(a(0));
      return object ? ownership.autorelease(object) : 0;
    },
    _objc_copyWeak: (a: GuestArguments) => copyWeak(a(0), a(1)),
    _objc_moveWeak: (a: GuestArguments) => {
      copyWeak(a(0), a(1));
      weak.store(a(1), 0);
    },
    _objc_storeStrong: async (a: GuestArguments) => {
      const location = a(0),
        value = a(1),
        previous = memory.read(location);
      if (value === previous) return;
      if (value) ownership.retain(value);
      memory.write(location, value);
      if (previous) await ownership.releaseFromHost(previous);
    },
    _objc_retainAutorelease: (a: GuestArguments) =>
      a(0) ? ownership.autorelease(ownership.retain(a(0))) : 0,
    _objc_retainAutoreleaseReturnValue: (a: GuestArguments) =>
      a(0) ? ownership.autorelease(ownership.retain(a(0))) : 0,
    _objc_retainBlock: (a: GuestArguments) => (a(0) ? late.dispatch().copy(a(0)) : 0),
  };
}
