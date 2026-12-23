import { read32, write32, type GuestMemory } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import type { GuestImport } from "./guest-imports";

/** mach_header, whose load commands follow it. */
const Header = { CommandCount: 16, Bytes: 28 } as const;
/** segment_command, whose sections follow it. */
const Segment = { Size: 4, Name: 8, Address: 24, Length: 28, SectionCount: 48, Bytes: 56 } as const;
const Section = { Segment: 16, Address: 32, Length: 36, Bytes: 68 } as const;
const LC_SEGMENT = 1;
const NAME_BYTES = 16;
const Arg = { Third: 2, Fourth: 3 } as const;

/** The segment commands of the image whose header is mapped at `header`. */
function* segments(cpu: GuestMemory, header: number): Generator<number> {
  let command = header + Header.Bytes;
  for (let left = read32(cpu, header + Header.CommandCount); left > 0; left--) {
    if (read32(cpu, command) === LC_SEGMENT) yield command;
    command += read32(cpu, command + Segment.Size);
  }
}

/** Compares a name field with a C string as strncmp does over the field's 16 bytes. */
function named(cpu: GuestMemory, field: number, name: number): boolean {
  for (let k = 0; k < NAME_BYTES; k++) {
    const byte = cpu.read(field + k, 1)[0];
    if (byte !== cpu.read(name + k, 1)[0]) return false;
    if (!byte) return true;
  }
  return true;
}

function segmentNamed(cpu: GuestMemory, header: number, name: number): number {
  for (const segment of segments(cpu, header))
    if (named(cpu, segment + Segment.Name, name)) return segment;
  return 0;
}

/** A section of any segment command: MH_OBJECT files keep all of them in one nameless segment. */
function sectionNamed(cpu: GuestMemory, header: number, segmentName: number, name: number): number {
  for (const segment of segments(cpu, header)) {
    const end =
      segment + Segment.Bytes + read32(cpu, segment + Segment.SectionCount) * Section.Bytes;
    for (let at = segment + Segment.Bytes; at < end; at += Section.Bytes)
      if (named(cpu, at, name) && named(cpu, at + Section.Segment, segmentName)) return at;
  }
  return 0;
}

/**
 * <mach-o/getsect.h>: looks sections and segments up in the load commands the image maps with its
 * text. No image is slid, so the addresses in them are the ones in memory.
 */
export function imageSectionImports(
  cpu: GuestMemory,
  executable: number,
  string: (text: string) => number,
): Record<string, GuestImport> {
  /** Stores a section's or segment's size and returns its address. */
  const data = (at: number, offset: { Address: number; Length: number }, size: number): number => {
    write32(cpu, size, at && read32(cpu, at + offset.Length));
    return at && read32(cpu, at + offset.Address);
  };
  const endOf = (segment: number): number =>
    segment && read32(cpu, segment + Segment.Address) + read32(cpu, segment + Segment.Length);
  const fromHeader = (a: GuestArguments): number => sectionNamed(cpu, a(0), a(1), a(Arg.Third));
  const sized = (a: GuestArguments): number => data(fromHeader(a), Section, a(Arg.Fourth));
  return {
    _getsectbynamefromheader: fromHeader,
    _getsectdatafromheader: sized,
    _getsectiondata: sized,
    _getsegmentdata: (a) => data(segmentNamed(cpu, a(0), a(1)), Segment, a(Arg.Third)),
    _getsectbyname: (a) => sectionNamed(cpu, executable, a(0), a(1)),
    _getsectdata: (a) => data(sectionNamed(cpu, executable, a(0), a(1)), Section, a(Arg.Third)),
    _getsegbyname: (a) => segmentNamed(cpu, executable, a(0)),
    _get_etext: () => endOf(segmentNamed(cpu, executable, string("__TEXT"))),
    _get_edata: () => endOf(segmentNamed(cpu, executable, string("__DATA"))),
    _get_end: () => Math.max(...[...segments(cpu, executable)].map(endOf)),
    __NSGetMachExecuteHeader: () => executable,
  };
}
