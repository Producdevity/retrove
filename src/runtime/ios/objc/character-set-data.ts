import type { CharacterSetData } from "../foundation/character-set-host";
import { DataField } from "../foundation/data";
import type { ObjcCore } from "./core";

/** NSData for character set bitmaps, over the guest heap. */
export function characterSetData({ guest, ownership, data, memory }: ObjcCore): CharacterSetData {
  return {
    create: (bytes) => {
      const block = guest.heap.alloc(Math.max(1, bytes.length));
      try {
        guest.cpu.write(block, bytes);
        return ownership.autorelease(data.createData(block, bytes.length));
      } finally {
        guest.heap.free(block);
      }
    },
    bytes: (pointer) =>
      memory
        .bytes(memory.read(pointer + DataField.Bytes), memory.read(pointer + DataField.Length))
        .slice(),
  };
}
