import { GeBits } from "./guest-ge";
import { QBit } from "./guest-q";

const BelowFlags = 0x0fffffff;
/** CPSR bits kept in the saved base: everything below the NZCV nibble except GE and Q, which live in the state block. */
export const CpsrBase = BelowFlags & ~GeBits.CpsrMask & ~QBit.CpsrMask;
