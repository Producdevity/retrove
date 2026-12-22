import { read32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";

/** Reads a va_list argument by its word index. */
export type VariadicWords = (index: number) => number;

export function variadicList(cpu: GuestMemory, ap: number): VariadicWords {
  return (index) => read32(cpu, ap + index * WORD_BYTES);
}
