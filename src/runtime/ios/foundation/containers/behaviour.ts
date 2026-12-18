import { readString } from "../../../memory/guest-memory";
import { GuestRaise, ExceptionName } from "../exceptions";
import { HEX_RADIX } from "../host/constants";
import type { FoundationContext } from "../host/types";
import { identityEquality, objectEquality } from "./object-equality";
import type { Equality } from "./object-index";
import {
  MEMORY_MASK,
  PERSONALITY_MASK,
  POINTER_COPY_IN,
  PointerMemory,
  PointerPersonality,
  type PointerFunctionsState,
} from "./pointer-options";

const BOOL_MASK = 0xff;
const NSOBJECT = "NSObject";
/** What a collection does with a pointer it stores, derived from its NSPointerFunctions. */
export interface PointerBehaviour {
  readonly weak: boolean;
  readonly equality: Equality;
  /** Takes what the collection holds for a pointer being stored; the result is what to store. */
  acquire(pointer: number): Promise<number>;
  relinquish(pointer: number): Promise<void>;
  describe(pointer: number): Promise<string>;
}
export type BehaviourFactory = (state: PointerFunctionsState) => PointerBehaviour;
const isObjectPersonality = (personality: number): boolean =>
  personality === PointerPersonality.Object || personality === PointerPersonality.ObjectPointer;
export function behaviourFactory(ctx: FoundationContext): BehaviourFactory {
  const { numbers } = ctx.state;
  const object = objectEquality({
    isKind: ctx.isKind,
    text: ctx.text,
    numbers,
    lookup: ctx.lookup,
    classOf: ctx.read,
    rootClass: ctx.h.classPointer(NSOBJECT),
    send: ctx.send,
  });
  const call = async (fn: number, args: number[]): Promise<number> => {
    const result = await ctx.callBlock(fn, args);
    return typeof result === "number" ? result : 0;
  };
  const equalityFor = (state: PointerFunctionsState, personality: number): Equality => {
    if (state.isEqual)
      return {
        key: () => undefined,
        equal: async (stored, probe) =>
          ((await call(state.isEqual, [stored, probe, state.size])) & BOOL_MASK) !== 0,
      };
    switch (personality) {
      case PointerPersonality.Object:
        return object;
      case PointerPersonality.CString:
        return {
          key: (pointer) => `c:${pointer ? readString(ctx.cpu, pointer) : ""}`,
          equal: (stored, probe) =>
            Promise.resolve(readString(ctx.cpu, stored) === readString(ctx.cpu, probe)),
        };
      case PointerPersonality.Struct:
        return structEquality(ctx, state);
      default:
        return identityEquality;
    }
  };
  return (state) => {
    const memory = state.options & MEMORY_MASK,
      personality = state.options & PERSONALITY_MASK;
    if (memory === PointerMemory.Malloc || memory === PointerMemory.MachVirtual)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "Malloc and virtual-memory pointer options are not supported",
      );
    const weak = memory === PointerMemory.Weak || memory === PointerMemory.ZeroingWeak,
      retains = memory === PointerMemory.Strong && isObjectPersonality(personality),
      copies = (state.options & POINTER_COPY_IN) !== 0 && isObjectPersonality(personality);
    return {
      weak,
      equality: equalityFor(state, personality),
      acquire: async (pointer) => {
        if (state.acquire) return call(state.acquire, [pointer, state.size, Number(copies)]);
        if (copies && pointer) return pointerOf(await ctx.send(pointer, "copy", []));
        return retains ? ctx.retain(pointer) : pointer;
      },
      relinquish: async (pointer) => {
        if (state.relinquish) await call(state.relinquish, [pointer, state.size]);
        else if (retains || copies) await ctx.release(pointer);
      },
      describe: async (pointer) => {
        if (state.describe) {
          const text = await call(state.describe, [pointer]);
          return text ? ctx.text(text) : "";
        }
        if (isObjectPersonality(personality) && pointer)
          return ctx.text(pointerOf(await ctx.send(pointer, "description", [])));
        return `0x${pointer.toString(HEX_RADIX)}`;
      },
    };
  };
}
function pointerOf(result: unknown): number {
  if (typeof result !== "number") throw new Error("Expected an Objective-C object result.");
  return result;
}
function structEquality(ctx: FoundationContext, state: PointerFunctionsState): Equality {
  const size = async (pointer: number): Promise<number> => {
    if (!state.size)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "Struct personality needs a size function",
      );
    const result = await ctx.callBlock(state.size, [pointer]);
    return typeof result === "number" ? result : 0;
  };
  return {
    key: () => undefined,
    equal: async (stored, probe) => {
      const length = await size(stored);
      if (length !== (await size(probe))) return false;
      const left = ctx.cpu.read(stored, length),
        right = ctx.cpu.read(probe, length);
      return left.every((byte, index) => byte === right[index]);
    },
  };
}
