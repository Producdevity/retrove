import { WORD_BYTES } from "../ios/abi/scalars";
import type { GuestArguments } from "../ios/objc/host";
import { registerValue } from "../ios/threads/thread-types";
import type { Heap } from "../memory/guest-memory";
import { write32, type GuestMemory } from "../memory/guest-memory";
import { ARGUMENT_REGISTERS } from "./remote/graphics-channel";
import type { GraphicsLink } from "./remote/graphics-link";

type GlFunction = (args: GuestArguments) => unknown;
/** Calls the OpenGL ES function `name` (with its `_gl` prefix) with the words a guest call passes. */
export type GlInvoke = (name: string, words: readonly number[]) => Promise<number>;

/** The imports of a context that lives on this thread. */
export function localGlInvoke(functions: ReadonlyMap<string, GlFunction | undefined>): GlInvoke {
  return async (name, words) => {
    const call = functions.get(name);
    if (!call) throw new TypeError(`${name} is not an OpenGL ES function`);
    const result: unknown = await call((index) => words[index] ?? 0);
    return result === undefined ? 0 : registerValue(result);
  };
}

interface RemoteHost {
  readonly link: Pick<GraphicsLink, "call" | "index">;
  readonly heap: Pick<Heap, "alloc" | "free">;
  readonly memory: GuestMemory;
  readonly state: () => readonly [api: number, context: number];
}
/** The imports of a context that lives on a graphics worker; words past the registers go on a stack block. */
export function remoteGlInvoke({ link, heap, memory, state }: RemoteHost): GlInvoke {
  return async (name, words) => {
    const index = link.index(name);
    if (index === undefined) throw new TypeError(`${name} is not an OpenGL ES function`);
    const spilled = words.slice(ARGUMENT_REGISTERS);
    const stack = spilled.length ? heap.alloc(spilled.length * WORD_BYTES) : 0;
    spilled.forEach((word, offset) => write32(memory, stack + offset * WORD_BYTES, word));
    try {
      const [api, context] = state();
      const result = await link.call(index, {
        registers: Array.from(
          { length: ARGUMENT_REGISTERS },
          (_, register) => words[register] ?? 0,
        ),
        sp: stack,
        api,
        context,
      });
      return result ?? 0;
    } finally {
      heap.free(stack);
    }
  };
}
