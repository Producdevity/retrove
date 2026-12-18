import { WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestMemory } from "../../memory/guest-memory";

/** Writes floats where a struct result is returned through the pointer in r0. */
export function storeFloats(
  memory: Pick<GuestMemory, "write">,
  destination: number,
  values: readonly number[],
): number {
  const view = new DataView(new ArrayBuffer(values.length * WORD_BYTES));
  values.forEach((value, index) => view.setFloat32(index * WORD_BYTES, value, true));
  memory.write(destination, new Uint8Array(view.buffer));
  return destination;
}
