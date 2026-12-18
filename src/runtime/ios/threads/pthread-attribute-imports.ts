import { write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import { ThreadDetach, type ThreadAttributes, type ThreadOptions } from "./attributes";
import { ThreadError, type ThreadCpu } from "./thread-types";

const Arg = { Third: 2 } as const;

/** pthread_attr_get* and the setters for stack placement, guard size, scope and scheduling. */
export function attributeAccessImports(cpu: ThreadCpu, attrs: ThreadAttributes) {
  const read =
    (value: (options: ThreadOptions) => number) =>
    (a: GuestArguments): number => {
      const options = attrs.get(a(0));
      if (!options || !a(1)) return ThreadError.Invalid;
      write32(cpu, a(1), value(options));
      return 0;
    };
  const stackBase = (options: ThreadOptions): number =>
    options.stackTop ? options.stackTop - options.size : 0;
  return {
    _pthread_attr_getdetachstate: read((o) =>
      o.detached ? ThreadDetach.Detached : ThreadDetach.Joinable,
    ),
    _pthread_attr_getguardsize: read((o) => o.guard),
    _pthread_attr_getinheritsched: read((o) => o.inherit),
    _pthread_attr_getschedparam: read((o) => o.priority),
    _pthread_attr_getschedpolicy: read((o) => o.policy),
    _pthread_attr_getscope: read((o) => o.scope),
    _pthread_attr_getstacksize: read((o) => o.size),
    _pthread_attr_getstackaddr: read((o) => o.stackTop),
    _pthread_attr_getstack: (a: GuestArguments) => {
      const options = attrs.get(a(0));
      if (!options || !a(1) || !a(Arg.Third)) return ThreadError.Invalid;
      write32(cpu, a(1), stackBase(options));
      write32(cpu, a(Arg.Third), options.size);
      return 0;
    },
    _pthread_attr_setguardsize: (a: GuestArguments) => attrs.guardSize(a(0), a(1)),
    _pthread_attr_setinheritsched: (a: GuestArguments) => attrs.inheritSched(a(0), a(1)),
    _pthread_attr_setscope: (a: GuestArguments) => attrs.scope(a(0), a(1)),
    _pthread_attr_setstackaddr: (a: GuestArguments) => attrs.stackAddress(a(0), a(1)),
    _pthread_attr_setstack: (a: GuestArguments) => attrs.stack(a(0), a(1), a(Arg.Third)),
  };
}
