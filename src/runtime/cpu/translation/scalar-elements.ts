import type { Code } from "./wasm-code";
import { Op } from "./wasm-opcodes";
import { Signed, Unsigned, type SimdOpName } from "./wasm-simd";
import { ElementSize, type ElementBits } from "./vector-instruction";

/** What an element operation reads: its operands and a copy of the shift amount, in locals of the element's type. */
export interface ElementLocals {
  readonly x: number;
  readonly y: number;
  /** i32 shift amount. */
  readonly amount: number;
  /** Spare local of the element's type. */
  readonly spare: number;
}
/** Shape of an operation: how many vectors it takes and where its elements come from and go to. */
export interface ElementOperation {
  readonly name: SimdOpName;
  readonly unsigned: boolean;
  /** Element size of the operands and of the result. */
  readonly from: ElementBits;
  readonly to: ElementBits;
}

const Wide = 64;
const Base = 2;
const Unary = new Set<SimdOpName>(["neg", "abs", "extend", "addPairs"]);
const Shifts = new Set<SimdOpName>(["shl", "shr"]);
export const takesAmount = ({ name }: ElementOperation): boolean => Shifts.has(name);
export const takesPair = ({ name }: ElementOperation): boolean =>
  !Unary.has(name) && !Shifts.has(name);

const Wider = { 8: 16, 16: 32, 32: 64, 64: 64 } as const;
const Sizes = Object.values(ElementSize);
const Names = [
  "add",
  "sub",
  "mul",
  "neg",
  "abs",
  "shl",
  "shr",
  "eq",
  "gt",
  "ge",
  "lt",
  "min",
  "max",
  "addSaturate",
  "subSaturate",
  "extend",
  "mulWide",
  "addPairs",
  "narrow",
] as const satisfies readonly SimdOpName[];

function operation(name: SimdOpName, bits: ElementBits, unsigned: boolean): ElementOperation {
  if (name === "narrow") return { name, unsigned, from: Wider[bits], to: bits };
  const widens = name === "extend" || name === "mulWide" || name === "addPairs";
  return { name, unsigned, from: bits, to: widens ? Wider[bits] : bits };
}
/** The lane-wise operations by their SIMD opcode. */
export const ElementOperations: ReadonlyMap<number, ElementOperation> = new Map(
  [Unsigned, Signed].flatMap((table) =>
    Names.flatMap((name) => {
      const opcodes: Partial<Record<ElementBits, number>> = table[name];
      return Sizes.flatMap((bits): [number, ElementOperation][] => {
        const opcode = opcodes[bits];
        return opcode === undefined ? [] : [[opcode, operation(name, bits, table === Unsigned)]];
      });
    }),
  ),
);

const Integer = {
  add: [Op.I32Add, Op.I64Add],
  sub: [Op.I32Sub, Op.I64Sub],
  mul: [Op.I32Mul, Op.I64Mul],
  shl: [Op.I32Shl, Op.I64Shl],
  shrS: [Op.I32ShrS, Op.I64ShrS],
  shrU: [Op.I32ShrU, Op.I64ShrU],
  eq: [Op.I32Eq, Op.I64Eq],
  ltS: [Op.I32LtS, Op.I64LtS],
  gtS: [Op.I32GtS, Op.I64GtS],
  geS: [Op.I32GeS, Op.I64GeS],
  ltU: [Op.I32LtU, Op.I32LtU],
  gtU: [Op.I32GtU, Op.I32GtU],
  geU: [Op.I32GeU, Op.I32GeU],
} as const;

function clamp(c: Code, bits: ElementBits, unsigned: boolean, value: number): void {
  const low = unsigned ? 0 : -(Base ** (bits - 1)),
    high = low + Base ** bits - 1;
  c.set(value).i32(high).get(value).get(value).i32(high).op(Op.I32GtS, Op.Select).set(value);
  c.i32(low).get(value).get(value).i32(low).op(Op.I32LtS, Op.Select);
}

/**
 * Pushes the result element for the operands in `locals`. They are zero-extended for unsigned operations and
 * sign-extended for others; bits of the result above its own size are left to the caller.
 */
export function emitElement(c: Code, operation: ElementOperation, locals: ElementLocals): void {
  const { name, unsigned, from, to } = operation,
    { x, y, amount, spare } = locals,
    wide = to === Wide;
  const op = (key: keyof typeof Integer) => c.op(Integer[key][wide ? 1 : 0]),
    zero = () => (wide ? c.i64(BigInt(0)) : c.i32(0)),
    signs = unsigned ? "U" : "S";
  const mask = (key: keyof typeof Integer) => {
    zero().get(x).get(y);
    op(key);
    if (wide) c.op(Op.I64ExtendI32U);
    op("sub");
  };
  switch (name) {
    case "add":
    case "sub":
    case "mul":
      c.get(x).get(y);
      op(name);
      return;
    case "mulWide":
      c.get(x).get(y);
      op("mul");
      return;
    case "addPairs":
      c.get(x).get(y);
      op("add");
      return;
    case "addSaturate":
    case "subSaturate":
      c.get(x).get(y);
      op(name === "addSaturate" ? "add" : "sub");
      return clamp(c, to, unsigned, spare);
    case "neg":
      zero().get(x);
      op("sub");
      return;
    case "abs":
      zero().get(x);
      op("sub");
      c.get(x).get(x);
      zero();
      op("ltS");
      c.op(Op.Select);
      return;
    case "extend":
      c.get(x);
      return;
    case "shl":
    case "shr":
      // Amounts are taken modulo the element size.
      c.get(x)
        .get(amount)
        .i32(from - 1)
        .op(Op.I32And);
      if (wide) c.op(Op.I64ExtendI32U);
      op(name === "shl" ? "shl" : `shr${signs}`);
      return;
    case "eq":
      return mask("eq");
    case "gt":
    case "ge":
    case "lt":
      return mask(`${name}${signs}`);
    case "min":
    case "max":
      c.get(x).get(y).get(x).get(y);
      op(name === "min" ? `lt${signs}` : `gt${signs}`);
      c.op(Op.Select);
      return;
    case "narrow":
      c.get(x);
      return clamp(c, to, unsigned, spare);
  }
}
/** The operands' extension: saturating narrows read signed elements whatever their result is. */
export const readsUnsigned = ({ name, unsigned }: ElementOperation): boolean =>
  unsigned && name !== "narrow";
/** Whether a result element is made of two neighbours. */
export const foldsPairs = ({ name }: ElementOperation): boolean => name === "addPairs";
/** Whether the operands fill one half of the result each. */
export const joinsHalves = ({ name }: ElementOperation): boolean => name === "narrow";
