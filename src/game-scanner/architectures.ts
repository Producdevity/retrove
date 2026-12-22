import { ARM_CPU_TYPE, LoadCommand, sub, view, word } from "../runtime/ios/macho/format";
import { selectSlice } from "../runtime/ios/macho/slice";

const Magic = {
  Thin32: 0xfeedface,
  Thin64: 0xfeedfacf,
  Fat: 0xcafebabe,
  FatSwapped: 0xbebafeca,
} as const;
const THIN: readonly number[] = [Magic.Thin32, Magic.Thin64];
const Header = { CpuType: 4, Subtype: 8, CommandCount: 16, Bytes: 28 } as const;
const Fat = { Count: 4, Entries: 8, EntryBytes: 20, Subtype: 4 } as const;
const Command = { Size: 4, HeaderBytes: 8, CryptId: 16 } as const;
const SUBTYPE_MASK = 0xffffff;
const ARM64_CPU_TYPE = 0x0100000c;
const X86_CPU_TYPE = 7;
const X86_64_CPU_TYPE = 0x01000007;
const NAMES: ReadonlyMap<number, Readonly<Record<number, string>>> = new Map([
  [ARM_CPU_TYPE, { 6: "armv6", 9: "armv7", 11: "armv7s" }],
  [ARM64_CPU_TYPE, { 0: "arm64", 1: "arm64", 2: "arm64e" }],
  [X86_CPU_TYPE, { 3: "i386" }],
  [X86_64_CPU_TYPE, { 3: "x86_64" }],
]);

export interface Architecture {
  readonly name: string;
  readonly is32BitArm: boolean;
}
function architecture(cpu: number, subtype: number): Architecture {
  const plain = subtype & SUBTYPE_MASK;
  return {
    name: NAMES.get(cpu)?.[plain] ?? `unknown (CPU ${cpu}, subtype ${plain})`,
    is32BitArm: cpu === ARM_CPU_TYPE,
  };
}

/** The architectures an executable holds code for. */
export function architectures(bytes: Uint8Array): Architecture[] {
  const data = view(sub(bytes, 0, Fat.Entries, "executable header"));
  if (THIN.includes(word(data, 0))) {
    const header = view(sub(bytes, 0, Header.Bytes, "executable header"));
    return [architecture(word(header, Header.CpuType), word(header, Header.Subtype))];
  }
  const magic = data.getUint32(0),
    swapped = magic === Magic.FatSwapped;
  if (magic !== Magic.Fat && !swapped) throw new Error("The executable is not a Mach-O file");
  const count = data.getUint32(Fat.Count, swapped);
  const table = view(sub(bytes, Fat.Entries, count * Fat.EntryBytes, "architecture table"));
  return Array.from({ length: count }, (_, index) =>
    architecture(
      table.getUint32(index * Fat.EntryBytes, swapped),
      table.getUint32(index * Fat.EntryBytes + Fat.Subtype, swapped),
    ),
  );
}

/**
 * The 32-bit ARM code Retrove would run, and whether it is still encrypted. Only code and strings
 * are encrypted, not the import tables, so the marker is cleared here to let the parser read them.
 */
export function armExecutable(bytes: Uint8Array): { slice: Uint8Array; encrypted: boolean } {
  const slice = selectSlice(bytes),
    data = view(slice);
  let encrypted = false,
    at: number = Header.Bytes;
  for (let left = word(data, Header.CommandCount); left > 0; left--) {
    sub(slice, at, Command.HeaderBytes, "load command");
    const size = word(data, at + Command.Size);
    sub(slice, at, size, "load command");
    if (size < Command.HeaderBytes) throw new Error("Mach-O: invalid load command size");
    if (word(data, at) === LoadCommand.Encryption && word(data, at + Command.CryptId)) {
      encrypted = true;
      data.setUint32(at + Command.CryptId, 0, true);
    }
    at += size;
  }
  return { slice, encrypted };
}
