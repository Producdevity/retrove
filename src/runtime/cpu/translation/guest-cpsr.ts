import { GeBits } from "./guest-ge";
import { ItBits } from "./guest-it";
import { QBit } from "./guest-q";

const BelowFlags = 0x0fffffff;
/** CPSR bits kept in the saved base: everything below the NZCV nibble except GE, Q and the IT state, which live in the state block. */
export const CpsrBase = BelowFlags & ~GeBits.CpsrMask & ~QBit.CpsrMask & ~ItBits.CpsrMask;
