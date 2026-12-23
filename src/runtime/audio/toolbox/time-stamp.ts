import type { GuestMemory } from "../../memory/guest-memory";

const BYTES = 64;
const Offset = { Sample: 0, Host: 8, Rate: 16, Flags: 56 } as const;
/** AudioTimeStampFlags. */
export const Valid = { Sample: 1, Host: 2, Rate: 4 } as const;
const NANOSECONDS_PER_MILLISECOND = 1_000_000;
const NANOSECONDS_PER_SECOND = 1_000_000_000;

/** The parts of an AudioTimeStamp that are valid. */
export interface TimeStamp {
  sample?: number | undefined;
  /** mach_absolute_time, which counts nanoseconds here. */
  host?: number | undefined;
  rate?: number | undefined;
}
export const hostNow = (): number => performance.now() * NANOSECONDS_PER_MILLISECOND;
export const seconds = (nanoseconds: number): number => nanoseconds / NANOSECONDS_PER_SECOND;
export const nanoseconds = (time: number): number => time * NANOSECONDS_PER_SECOND;

export function stampFlags(cpu: GuestMemory, at: number): number {
  const bytes = cpu.read(at + Offset.Flags, Uint32Array.BYTES_PER_ELEMENT);
  return new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
}
export function readTimeStamp(cpu: GuestMemory, at: number): TimeStamp {
  const bytes = cpu.read(at, BYTES),
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    flags = view.getUint32(Offset.Flags, true);
  return {
    sample: flags & Valid.Sample ? view.getFloat64(Offset.Sample, true) : undefined,
    host: flags & Valid.Host ? Number(view.getBigUint64(Offset.Host, true)) : undefined,
    rate: flags & Valid.Rate ? view.getFloat64(Offset.Rate, true) : undefined,
  };
}
export function writeTimeStamp(cpu: GuestMemory, at: number, stamp: TimeStamp): void {
  const bytes = new Uint8Array(BYTES),
    view = new DataView(bytes.buffer);
  let flags = 0;
  if (stamp.sample !== undefined) {
    flags |= Valid.Sample;
    view.setFloat64(Offset.Sample, stamp.sample, true);
  }
  if (stamp.host !== undefined) {
    flags |= Valid.Host;
    view.setBigUint64(Offset.Host, BigInt(Math.max(0, Math.round(stamp.host))), true);
  }
  if (stamp.rate !== undefined) {
    flags |= Valid.Rate;
    view.setFloat64(Offset.Rate, stamp.rate, true);
  }
  view.setUint32(Offset.Flags, flags, true);
  cpu.write(at, bytes);
}
