import { fill, read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import { Errno, type ErrnoAddress } from "../bsd-errno";
import type { SystemImport } from "./types";

/** struct termios: four flag words, twenty control characters and the two speeds. */
const Field = {
  Input: 0,
  Output: 4,
  Control: 8,
  Local: 12,
  Minimum: 32,
  Time: 33,
  InputSpeed: 36,
  OutputSpeed: 40,
} as const;
/** cfmakeraw's changes: the flags it clears, then those it sets. */
const RawMode = {
  InputClear: 0x27fe,
  InputSet: 0x1,
  OutputClear: 0x1,
  ControlClear: 0x1300,
  ControlSet: 0xb00,
  LocalClear: 0xa040059e,
} as const;
const Action = { Now: 0, Drain: 1, Flush: 2, Soft: 0x10 } as const;
const ACTIONS: readonly number[] = [Action.Now, Action.Drain, Action.Flush];
const QUEUES: readonly number[] = Object.values({ Input: 1, Output: 2, Both: 3 });
const FLOWS: readonly number[] = Object.values({ OutOff: 1, OutOn: 2, InOff: 3, InOn: 4 });

/** Terminal control. No descriptor of the app is a terminal, so only the termios edits succeed. */
export function terminalImports(
  cpu: GuestMemory,
  errno: ErrnoAddress,
  exists: (fd: number) => boolean,
): Record<string, SystemImport> {
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return -1;
  };
  const device: SystemImport = (a) =>
    fail(exists(a(0) | 0) ? Errno.InappropriateIoctl : Errno.BadDescriptor);
  const checked =
    (valid: (value: number) => boolean): SystemImport =>
    (a) =>
      valid(a(1)) ? device(a) : fail(Errno.Invalid);
  const edit = (address: number, clear: number, set: number): void =>
    write32(cpu, address, (read32(cpu, address) & ~clear) | set);
  const speed =
    (...fields: readonly number[]): SystemImport =>
    (a) => {
      for (const field of fields) write32(cpu, a(0) + field, a(1));
      return 0;
    };
  return {
    _tcgetattr: device,
    _tcsetattr: checked((action) => ACTIONS.includes(action & ~Action.Soft)),
    _tcflush: checked((queue) => QUEUES.includes(queue)),
    _tcflow: checked((flow) => FLOWS.includes(flow)),
    _tcdrain: device,
    _tcsendbreak: device,
    _tcgetpgrp: device,
    _tcsetpgrp: device,
    _tcgetsid: device,
    _cfgetispeed: (a) => read32(cpu, a(0) + Field.InputSpeed),
    _cfgetospeed: (a) => read32(cpu, a(0) + Field.OutputSpeed),
    _cfsetispeed: speed(Field.InputSpeed),
    _cfsetospeed: speed(Field.OutputSpeed),
    _cfsetspeed: speed(Field.InputSpeed, Field.OutputSpeed),
    _cfmakeraw: (a) => {
      edit(a(0) + Field.Input, RawMode.InputClear, RawMode.InputSet);
      edit(a(0) + Field.Output, RawMode.OutputClear, 0);
      edit(a(0) + Field.Control, RawMode.ControlClear, RawMode.ControlSet);
      edit(a(0) + Field.Local, RawMode.LocalClear, 0);
      fill(cpu, a(0) + Field.Minimum, 1, Field.Time - Field.Minimum);
      fill(cpu, a(0) + Field.Time, 0, 1);
    },
  };
}
