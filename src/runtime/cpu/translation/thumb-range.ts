import { HalfBytes, WordBytes, type InstructionSize } from "./bits";
import { Condition, nop, unsupported, type Instruction } from "./instruction";
import { decodeThumb16 } from "./thumb-16";
import { decodeThumb32 } from "./thumb-32";

/** Decoded Thumb instruction; `address` is the halfword address without the Thumb bit. */
export interface ThumbDecoded {
  readonly address: number;
  readonly size: InstructionSize;
  readonly instruction: Instruction;
  readonly itStart?: number;
  /** The IT state it runs in, inside a block. */
  readonly it?: number;
}

const Wide = { Shift: 11, Minimum: 0b11101 } as const;
const It = {
  Mask: 0xff00,
  Opcode: 0xbf00,
  State: 0xff,
  Pending: 0xf,
  ConditionShift: 4,
  Last: 7,
  Base: 0xe0,
  Advance: 0x1f,
} as const;

/** What is known about a range besides its bytes; addresses have no Thumb bit. */
export interface ThumbContext {
  /** Control-flow targets. */
  readonly roots: ReadonlySet<number>;
  /** Targets that no 32-bit instruction may span, so code after literal data decodes from its own start. */
  readonly splits: ReadonlySet<number>;
  /** Addresses that ran. */
  readonly ran: ReadonlySet<number>;
  /** The IT state at the start, when the code before it began a block. */
  readonly it?: number | undefined;
}
const Nothing: ThumbContext = { roots: new Set(), splits: new Set(), ran: new Set() };
type ReadHalf = (address: number) => number | undefined;

const isWide = (h1: number | undefined): h1 is number =>
  h1 !== undefined && h1 >>> Wide.Shift >= Wide.Minimum;

/** Whether a target lies inside the block of the IT instruction at `address` with the given `state`. */
function interrupted(
  address: number,
  state: number,
  half: ReadHalf,
  { roots, splits }: ThumbContext,
) {
  let at = address + HalfBytes;
  for (let it = state; it & It.Pending; it = advance(it)) {
    const wide = isWide(half(at));
    if (roots.has(at) || (wide && splits.has(at + HalfBytes))) return true;
    at += wide ? WordBytes : HalfBytes;
  }
  return false;
}
const advance = (it: number): number =>
  (it & It.Last) === 0 ? 0 : (it & It.Base) | ((it << 1) & It.Advance);

/**
 * Decodes a Thumb range sequentially so IT blocks assign conditions to the instructions they cover, also when a
 * block ends after `end`. Code never enters an IT block, so when a target lies inside one either the target or the
 * IT instruction is data. The IT instruction is then unsupported until it is known to have run; from then on
 * targets inside its block are ignored.
 */
export function decodeThumbRange(
  start: number,
  end: number,
  half: ReadHalf,
  context: ThumbContext = Nothing,
): ThumbDecoded[] {
  const out: ThumbDecoded[] = [];
  let it = context.it ?? 0,
    itStart = start;
  for (let address = start; address < end || it & It.Pending;) {
    const h1 = half(address),
      inIt = (it & It.Pending) !== 0,
      block = inIt ? { itStart, it } : {},
      wide = isWide(h1);
    if (h1 === undefined || (wide && !inIt && context.splits.has(address + HalfBytes))) {
      const instruction = unsupported(Condition.Always);
      out.push({ address, size: HalfBytes, instruction, ...block });
      address += HalfBytes;
      it = 0;
      continue;
    }
    if (!inIt && (h1 & It.Mask) === It.Opcode && h1 & It.Pending) {
      const state = h1 & It.State;
      const enters = context.ran.has(address) || !interrupted(address, state, half, context);
      out.push({
        address,
        size: HalfBytes,
        instruction: enters ? nop() : unsupported(Condition.Always),
      });
      if (enters) [it, itStart] = [state, address];
      address += HalfBytes;
      continue;
    }
    const cond = inIt ? it >>> It.ConditionShift : Condition.Always,
      size: InstructionSize = wide ? WordBytes : HalfBytes,
      h2 = wide ? half(address + HalfBytes) : undefined;
    const narrow = wide ? unsupported(cond) : decodeThumb16(h1, address, cond, inIt);
    const instruction = h2 === undefined ? narrow : decodeThumb32(h1, h2, address, cond);
    out.push({ address, size, instruction, ...block });
    it = advance(it);
    address += size;
  }
  return out;
}
