import { bytesView } from "../audio-file-format";
import type { StreamFormat } from "../audio-file-format";
import type { PacketTable } from "../audio-file-packets";

const Header = { Bytes: 24, Valid: 8, Priming: 16, Remainder: 20 } as const;
const BASE = 128;
const MASK = 127;

/** Appends `value` in groups of seven bits, high group first, each but the last with its top bit set. */
function variable(bytes: number[], value: number): void {
  const groups = [value & MASK];
  for (let rest = Math.floor(value / BASE); rest; rest = Math.floor(rest / BASE))
    groups.unshift((rest & MASK) | BASE);
  bytes.push(...groups);
}

/** The body of a CAF packet table chunk. */
export function packetTableChunk(
  table: PacketTable,
  format: StreamFormat,
  offsets: readonly number[],
  frames: readonly number[] | undefined,
): Uint8Array {
  const sizes: number[] = [];
  for (let index = 0; index < table.count; index++) {
    if (!format.packetBytes) variable(sizes, (offsets[index + 1] ?? 0) - (offsets[index] ?? 0));
    if (frames) variable(sizes, frames[index] ?? 0);
  }
  const bytes = new Uint8Array(Header.Bytes + sizes.length),
    view = bytesView(bytes);
  view.setBigInt64(0, BigInt(table.count));
  view.setBigInt64(Header.Valid, table.valid);
  view.setInt32(Header.Priming, table.priming);
  view.setInt32(Header.Remainder, table.remainder);
  bytes.set(sizes, Header.Bytes);
  return bytes;
}
