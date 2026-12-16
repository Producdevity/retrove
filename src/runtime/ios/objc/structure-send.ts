import { WORD_BYTES } from "../abi/scalars";
import type { ObjcCore } from "./core";
import { returnsStructure } from "./runtime-types";

/** Sends a message whose result is a structure, through objc_msgSend_stret's calling convention. */
export function structureSender({ memory, registry, messenger, guest }: ObjcCore) {
  return async (
    self: number,
    selector: string,
    args: number[],
    words: number,
  ): Promise<number[]> => {
    await messenger.initialize(registry.record(memory.read(self)).owner);
    const implementation = registry.lookup(memory.read(self), selector),
      output = memory.zero(words * WORD_BYTES);
    try {
      if (typeof implementation === "number")
        await guest.callGuest(implementation, [output, self, registry.selector(selector), ...args]);
      else if (implementation && returnsStructure(implementation))
        await implementation(self, (index) => args[index] ?? 0, output);
      else throw new Error(`No structure method ${selector}`);
      return Array.from({ length: words }, (_, index) => memory.read(output + index * WORD_BYTES));
    } finally {
      guest.heap.free(output);
    }
  };
}
