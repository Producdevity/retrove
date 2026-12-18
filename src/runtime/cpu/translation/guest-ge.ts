/** GE[3:0] lives in the state block as one word; CPSR carries it in bits 19:16. */
export const GeBits = {
  Shift: 16,
  Mask: 0xf,
  CpsrMask: 0x000f0000,
} as const;

export const geToCpsr = (ge: number): number => ((ge & GeBits.Mask) << GeBits.Shift) >>> 0;
export const geFromCpsr = (cpsr: number): number => (cpsr >>> GeBits.Shift) & GeBits.Mask;
