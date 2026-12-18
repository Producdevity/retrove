import { BLOCK_INVOKE_OFFSET } from "../foundation/host/constants";
import { BlockField } from "../threads/block-runtime";
import type { ObjcCore } from "./core";
import type { GuestArguments } from "./host";
import { typeSize } from "./invocation/encoding";
import { requiredGate } from "./runtime-types";
import type { GuestFunctions } from "./runtime-functions";

const HAS_SIGNATURE = 0x4000_0000;
const HAS_HELPERS = 0x200_0000;
const DESCRIPTOR_SIGNATURE = 8;
const DESCRIPTOR_SIGNATURE_WITH_HELPERS = 16;
const WORD_BYTES = 4;
/** The IMP's r0 to r3 and its stack words, forwarded to the block after `self`. */
const FORWARDED_WORDS = 8;
const FIRST_ARGUMENT = 2;
const AGGREGATES = "{[(";
interface BlockImplementation {
  block: number;
  readonly address: number;
  /** Whether the block returns a 64 bit scalar. */
  wide: boolean;
}
/** imp_implementationWithBlock, imp_getBlock and imp_removeBlock. */
export function blockImplementationFunctions({
  memory,
  guest,
  late,
  options,
}: ObjcCore): GuestFunctions {
  const slots = new Map<number, BlockImplementation>();
  const idle: BlockImplementation[] = [];
  const returnType = (block: number): string => {
    const flags = memory.read(block + BlockField.Flags);
    if (!(flags & HAS_SIGNATURE)) return "@";
    const descriptor = memory.read(block + BlockField.Descriptor);
    const at = flags & HAS_HELPERS ? DESCRIPTOR_SIGNATURE_WITH_HELPERS : DESCRIPTOR_SIGNATURE;
    return memory.cString(memory.read(descriptor + at));
  };
  const create = (): BlockImplementation => {
    const slot: BlockImplementation = {
      block: 0,
      wide: false,
      address: requiredGate(options.hostGate)(
        { name: `IMP block ${slots.size}`, library: "Foundation" },
        (args) => {
          if (!slot.block) throw new Error("Called an implementation whose block was removed");
          const forwarded = [
            slot.block,
            args(0),
            ...Array.from({ length: FORWARDED_WORDS - FIRST_ARGUMENT }, (_, index) =>
              args(index + FIRST_ARGUMENT),
            ),
          ];
          return guest.callGuest(
            memory.read(slot.block + BLOCK_INVOKE_OFFSET),
            forwarded,
            slot.wide,
          );
        },
      ),
    };
    slots.set(slot.address, slot);
    return slot;
  };
  return {
    _imp_implementationWithBlock: async (a: GuestArguments) => {
      if (!a(0)) return 0;
      const type = returnType(a(0)),
        size = typeSize(type);
      if (size > WORD_BYTES && AGGREGATES.includes(type.replace(/^[rnNoORV]+/, "")[0] ?? ""))
        throw new Error(
          "imp_implementationWithBlock does not support blocks returning a structure",
        );
      const slot = idle.pop() ?? create();
      slot.block = await late.dispatch().copy(a(0));
      slot.wide = size > WORD_BYTES;
      return slot.address;
    },
    _imp_getBlock: (a: GuestArguments) => slots.get(a(0))?.block ?? 0,
    _imp_removeBlock: async (a: GuestArguments) => {
      const slot = slots.get(a(0));
      if (!slot?.block) return 0;
      const block = slot.block;
      slot.block = 0;
      idle.push(slot);
      await late.dispatch().release(block);
      return 1;
    },
  };
}
