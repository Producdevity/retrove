import { write32, type GuestMemory, type Heap } from "../../memory/guest-memory";
import { RFC3394_IV } from "./key-wrap";

/** CCrfc3394_iv is a pointer to the eight default bytes; CCrfc3394_ivLen is their count. */
export function commonCryptoData(
  cpu: GuestMemory,
  heap: Pick<Heap, "zero">,
): ReadonlyMap<string, number> {
  const bytes = heap.zero(RFC3394_IV.length),
    pointer = heap.zero(Uint32Array.BYTES_PER_ELEMENT),
    length = heap.zero(Uint32Array.BYTES_PER_ELEMENT);
  cpu.write(bytes, RFC3394_IV);
  write32(cpu, pointer, bytes);
  write32(cpu, length, RFC3394_IV.length);
  return new Map([
    ["_CCrfc3394_iv", pointer],
    ["_CCrfc3394_ivLen", length],
  ]);
}
