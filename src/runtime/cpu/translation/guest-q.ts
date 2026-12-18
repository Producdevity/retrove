/** Q (sticky saturation) is one 0 or 1 word in the state block; CPSR carries it in bit 27. */
export const QBit = { Shift: 27, Mask: 1, CpsrMask: 0x08000000 } as const;

export const qToCpsr = (q: number): number => ((q & QBit.Mask) << QBit.Shift) >>> 0;
export const qFromCpsr = (cpsr: number): number => (cpsr >>> QBit.Shift) & QBit.Mask;
