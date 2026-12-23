import { read32, readString, write32 } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import { Errno } from "../bsd-errno";
import type { Failure, MappedMemory } from "../darwin-memory";
import type { GuestImport } from "../guest-imports";
import { SysctlValues } from "./values";

const MIN_DEPTH = 2;
const MAX_DEPTH = 12;
const Named = { Name: 0, Output: 1 } as const;
const Mib = { Pointer: 0, Length: 1, Output: 2 } as const;
const Translate = { Name: 0, Output: 1, Count: 2 } as const;

/** sysctl, sysctlbyname and sysctlnametomib. */
export function sysctlImports(
  cpu: MappedMemory,
  programName: string,
  failure: Failure,
): Record<"_sysctl" | "_sysctlbyname" | "_sysctlnametomib", GuestImport> {
  const values = new SysctlValues({ mappedBytes: () => cpu.mappedBytes, programName });
  /** `first` is the argument with the output buffer; its size and the new value follow. */
  const answer = (
    mib: readonly number[] | undefined,
    a: (index: number) => number,
    first: number,
  ): number => {
    const [output = 0, count = 0, replacement = 0, replacementSize = 0] = Array.from(
      { length: 4 },
      (_, index) => a(first + index),
    );
    if (replacement || replacementSize) return failure(Errno.NotPermitted);
    const bytes = mib && values.read(mib);
    if (!bytes) return failure(Errno.NoEntry);
    if (!count) return output ? failure(Errno.BadAddress) : 0;
    const size = output ? Math.min(bytes.length, read32(cpu, count)) : bytes.length;
    if (output && size) cpu.write(output, bytes.subarray(0, size));
    write32(cpu, count, size);
    return size === bytes.length ? 0 : failure(Errno.NoMemory);
  };
  return {
    _sysctlbyname: (a) =>
      a(Named.Name)
        ? answer(values.mib(readString(cpu, a(Named.Name))), a, Named.Output)
        : failure(Errno.BadAddress),
    _sysctl: (a) => {
      const length = a(Mib.Length);
      if (!a(Mib.Pointer)) return failure(Errno.BadAddress);
      if (length < MIN_DEPTH || length > MAX_DEPTH) return failure(Errno.Invalid);
      const mib = Array.from({ length }, (_, n) => read32(cpu, a(Mib.Pointer) + n * WORD_BYTES));
      return answer(mib, a, Mib.Output);
    },
    _sysctlnametomib: (a) => {
      const mib = values.mib(readString(cpu, a(Translate.Name))),
        room = read32(cpu, a(Translate.Count));
      if (!mib) return failure(Errno.NoEntry);
      if (room < mib.length) return failure(Errno.NoMemory);
      mib.forEach((number, n) => {
        write32(cpu, a(Translate.Output) + n * WORD_BYTES, number);
      });
      write32(cpu, a(Translate.Count), mib.length);
      return 0;
    },
  };
}
