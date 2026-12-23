const HEX = 16;
/** Thrown for guest code that neither translates nor has an interpreted fallback. */
export class GuestCodeError extends Error {
  constructor(readonly pc: number) {
    super(`Guest CPU cannot run the instruction at 0x${pc.toString(HEX)}.`);
  }
}
export const FETCH_BYTES = 4;
/** An instruction fetch from unmapped memory, reported like the interpreter's memory faults. */
export class GuestFetchFault extends Error {
  readonly faultAccess = "unmapped instruction fetch";
  readonly faultSize = FETCH_BYTES;
  readonly faultAddress: number;
  constructor(readonly pc: number) {
    super(`Guest CPU fault at 0x${pc.toString(HEX)}: Invalid instruction fetch (unmapped)`);
    this.faultAddress = (pc & ~1) >>> 0;
  }
}
