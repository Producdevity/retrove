/**
 * ITSTATE: the condition of the next instruction of a Thumb IT block, and the mask of those after it. It
 * is nonzero only where a fault stopped the CPU inside a block. The CPSR holds its bits 7 to 2 in bits
 * 15 to 10 and its bits 1 and 0 in bits 26 and 25.
 */
export const ItBits = { CpsrMask: 0x0600fc00 } as const;
const High = { Bits: 0xfc, Shift: 8 } as const;
const Low = { Bits: 0x3, Shift: 25 } as const;

export const itToCpsr = (it: number): number =>
  ((it & High.Bits) << High.Shift) | ((it & Low.Bits) << Low.Shift);
export const itFromCpsr = (cpsr: number): number =>
  ((cpsr >>> High.Shift) & High.Bits) | ((cpsr >>> Low.Shift) & Low.Bits);
