import { write32, type GuestMemory } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import { uptime, wallClock } from "../../threads/delayed-blocks";
import type { SystemImport } from "../system/types";
import { HOST_PORT, Kern } from "./constants";

/** SYSTEM_CLOCK and CALENDAR_CLOCK, and the names of their ports. */
const CLOCKS: readonly { readonly port: number; readonly now: () => bigint }[] = [
  { port: 0x903, now: uptime },
  { port: 0xa03, now: wallClock },
];
const NS_PER_SECOND = 1_000_000_000n;
/** CLOCK_GET_TIME_RES, the nanoseconds between two values. */
const RESOLUTION_FLAVOUR = 1;
const Resolution = { System: 1, Calendar: 1_000_000 } as const;
const Arg = { Third: 2, Fourth: 3 } as const;

/** host_get_clock_service and the clocks behind it. */
export function clockImports(
  cpu: GuestMemory,
  retain: (port: number) => number,
): Record<string, SystemImport> {
  const clockOf = (a: GuestArguments) => CLOCKS.find(({ port }) => port === a(0));
  return {
    _host_get_clock_service: (a) => {
      const clock = CLOCKS[a(1)];
      if (a(0) !== HOST_PORT || !clock) return Kern.InvalidArgument;
      write32(cpu, a(Arg.Third), retain(clock.port));
      return 0;
    },
    _clock_get_time: (a) => {
      const now = clockOf(a)?.now();
      if (now === undefined) return Kern.InvalidArgument;
      write32(cpu, a(1), Number(now / NS_PER_SECOND));
      write32(cpu, a(1) + WORD_BYTES, Number(now % NS_PER_SECOND));
      return 0;
    },
    _clock_get_attributes: (a) => {
      const clock = clockOf(a);
      if (!clock || a(1) !== RESOLUTION_FLAVOUR) return Kern.InvalidArgument;
      const { System, Calendar } = Resolution;
      write32(cpu, a(Arg.Third), clock.now === uptime ? System : Calendar);
      write32(cpu, a(Arg.Fourth), 1);
      return 0;
    },
  };
}
