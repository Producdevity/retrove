import type { ElementBits } from "./vector-instruction";

/** Operations on two vectors with equal elements. */
export type SimdPairOp =
  | "hadd"
  | "rhadd"
  | "hsub"
  | "qadd"
  | "qsub"
  | "sub"
  | "gt"
  | "ge"
  | "eq"
  | "tst"
  | "max"
  | "min"
  | "abd"
  | "mul"
  | "qdmulh"
  | "qrdmulh"
  /** Pairwise forms combine neighbours of the concatenation of both operands. */
  | "padd"
  | "pmax"
  | "pmin";
/** Operations on elements widened to twice their size. */
export type SimdLongOp = "add" | "sub" | "abd" | "mul" | "qdmul";
export type SimdUnaryOp =
  | "rev64"
  | "rev32"
  | "rev16"
  | "paddl"
  | "cls"
  | "clz"
  | "cnt"
  | "qabs"
  | "qneg"
  | "abs"
  | "neg"
  | "gt"
  | "ge"
  | "eq"
  | "le"
  | "lt";
export type SimdShiftOp = "rshr" | "sri" | "sli" | "qshl" | "qshlu";
/** The result is added to or subtracted from the destination; `q` forms saturate. */
export type Accumulate = "add" | "sub";

interface Elements {
  /** Element size of the operands before any widening, of the result for narrowing forms. */
  readonly bits: ElementBits;
  readonly unsigned: boolean;
  readonly d: number;
  readonly m: number;
}
/**
 * NEON element operations emitted as 128-bit Wasm SIMD. Registers are D numbers, `index` selects a scalar
 * element of Dm, and the sticky QC flag is not tracked.
 */
export type SimdElementInstruction =
  | (Elements & {
      readonly kind: "vspair";
      readonly op: SimdPairOp;
      readonly q: boolean;
      readonly n: number;
      readonly accumulate?: Accumulate | undefined;
      readonly index?: number;
    })
  | (Elements & {
      readonly kind: "vslong";
      readonly op: SimdLongOp;
      /** The first operand is a Q register that already has the wide elements. */
      readonly wide: boolean;
      readonly n: number;
      readonly accumulate?: Accumulate | undefined;
      readonly index?: number;
    })
  /** VADDHN, VSUBHN and their rounding forms: the high half of each sum, `bits` wide. */
  | (Elements & {
      readonly kind: "vshigh";
      readonly sub: boolean;
      readonly round: boolean;
      readonly n: number;
    })
  | (Elements & {
      readonly kind: "vsunary";
      readonly op: SimdUnaryOp;
      readonly q: boolean;
      readonly accumulate?: Accumulate | undefined;
    })
  | (Elements & {
      readonly kind: "vsshift";
      readonly op: SimdShiftOp;
      readonly q: boolean;
      readonly amount: number;
      readonly accumulate?: Accumulate | undefined;
    })
  /** VSHL, VQSHL, VRSHL and VQRSHL by the signed low byte of each element of n. */
  | (Elements & {
      readonly kind: "vsshiftreg";
      readonly q: boolean;
      readonly n: number;
      readonly round: boolean;
      readonly saturate: boolean;
    })
  /** Right shift of elements twice `bits` wide, saturated to signed or unsigned results. */
  | (Elements & {
      readonly kind: "vsshiftnarrow";
      readonly amount: number;
      readonly round: boolean;
      readonly saturate: "signed" | "unsigned" | undefined;
    })
  | (Elements & { readonly kind: "vsshiftlong"; readonly amount: number })
  | {
      readonly kind: "vstable";
      readonly keep: boolean;
      readonly count: number;
      readonly d: number;
      readonly n: number;
      readonly m: number;
    }
  | {
      readonly kind: "vslogicimm";
      readonly clear: boolean;
      readonly q: boolean;
      readonly d: number;
      readonly value: bigint;
    }
  | { readonly kind: "vsswap"; readonly q: boolean; readonly d: number; readonly m: number }
  | {
      readonly kind: "vsfused";
      readonly op: "fma" | "fms";
      readonly q: boolean;
      readonly d: number;
      readonly n: number;
      readonly m: number;
    }
  /** VABD.F32 and the magnitude compares VACGE and VACGT. */
  | {
      readonly kind: "vsmagnitude";
      readonly op: "abd" | "ge" | "gt";
      readonly q: boolean;
      readonly d: number;
      readonly n: number;
      readonly m: number;
    };

interface Structure {
  readonly load: boolean;
  readonly d: number;
  /** Elements per structure, kept `step` registers apart. */
  readonly count: number;
  readonly step: number;
  readonly bytes: number;
  readonly rn: number;
  readonly rm: number;
}
export type SimdStructureInstruction =
  /** VLD2-VLD4 and VST2-VST4 of whole registers. */
  | (Structure & { readonly kind: "vsstructures"; readonly repeat: number })
  /** One structure from or to lane `index`. */
  | (Structure & { readonly kind: "vslane"; readonly index: number })
  /** One structure to every lane; VLD1 fills `registers` registers. */
  | (Structure & { readonly kind: "vsall"; readonly registers: number });

export type SimdInstruction = SimdElementInstruction | SimdStructureInstruction;
