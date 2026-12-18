import { read32, type GuestMemory } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";

const MILLISECONDS_PER_SECOND = 1000;
const MICROSECONDS_PER_MILLISECOND = 1000;
const TIMEVAL_WORDS = 2;
/** utimes takes the access and modification times as two timevals; null means now. */
const MODIFIED_TIME = TIMEVAL_WORDS * WORD_BYTES;

/** The modification time, in milliseconds, of a `struct timeval[2]`; now when null. */
export function modifiedFromTimevals(cpu: GuestMemory, times: number): number {
  if (!times) return Date.now();
  const at = times + MODIFIED_TIME;
  return (
    (read32(cpu, at) | 0) * MILLISECONDS_PER_SECOND +
    read32(cpu, at + WORD_BYTES) / MICROSECONDS_PER_MILLISECOND
  );
}

/** The modification time of a `struct utimbuf` (actime, modtime); now when null. */
export function modifiedFromUtimbuf(cpu: GuestMemory, times: number): number {
  if (!times) return Date.now();
  return (read32(cpu, times + WORD_BYTES) | 0) * MILLISECONDS_PER_SECOND;
}
