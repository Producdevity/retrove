import {
  ElementOperations,
  emitElement,
  foldsPairs,
  joinsHalves,
  readsUnsigned,
  takesAmount,
  takesPair,
  type ElementOperation,
} from "./scalar-elements";
import {
  ByteBits,
  joinWide,
  multiplyHighRounded,
  pack,
  populationCount,
  readElement,
  shuffleBytes,
  splitWide,
  swizzleBytes,
  VectorBytes,
  VectorWords,
  WideBits,
  WordBits,
  WordBytes,
  type Words,
} from "./scalar-words";
import { Code } from "./wasm-code";
import { Op, Type, type ValueType } from "./wasm-opcodes";
import { Simd } from "./wasm-simd";

const Wides = 2;
const Pair = 2;
const MaskOperand = 2;
const Repeat = { Bytes: 0x01010101, Halves: 0x00010001, ByteMask: 0xff, HalfMask: 0xffff } as const;

/**
 * Code for engines without WebAssembly SIMD. A 128-bit value is four i32 on the stack and in locals, lowest first,
 * and every SIMD operation the translator emits becomes integer code. Vector locals have negative indices.
 */
export class ScalarCode extends Code {
  readonly #vectors: Words[] = [];
  readonly #operands: Words[] = [];
  #integers: Words | undefined;
  #wides: readonly [number, number, number] | undefined;

  override local(type: ValueType): number {
    if (type !== Type.V128) return super.local(type);
    this.#vectors.push(this.#words());
    return -this.#vectors.length;
  }
  override get(index: number): this {
    const words = this.wordsOf(index);
    if (!words) return super.get(index);
    for (const word of words) super.get(word);
    return this;
  }
  override set(index: number): this {
    const words = this.wordsOf(index);
    if (!words) return super.set(index);
    for (const word of [...words].reverse()) super.set(word);
    return this;
  }
  override tee(index: number): this {
    return this.wordsOf(index) ? this.set(index).get(index) : super.tee(index);
  }
  override wordsOf(vector: number): Words | undefined {
    return this.#vectors[-vector - 1];
  }
  override dropVector(): this {
    return this.op(...Array.from({ length: VectorWords }, () => Op.Drop));
  }
  override simdMemory(opcode: number, offset = 0): this {
    const { address } = this.#scratch(),
      loaded = opcode === Simd.Load ? VectorWords : VectorWords / Wides;
    this.set(address);
    for (let k = 0; k < VectorWords; k++)
      if (k < loaded) this.get(address).memory(Op.I32Load, offset + WordBytes * k);
      else this.i32(0);
    return this;
  }
  override simd(opcode: number, ...lanes: number[]): this {
    const element = ElementOperations.get(opcode);
    if (element) return this.#elements(element);
    return (
      this.#constant(opcode, lanes) ?? this.#lane(opcode, lanes) ?? this.#bitwise(opcode, lanes)
    );
  }

  #words(): Words {
    const word = () => super.local(Type.I32);
    return [word(), word(), word(), word()];
  }
  /** Locals for operand `k` of the operation being emitted. */
  #operand(k: number): Words {
    return (this.#operands[k] ??= this.#words());
  }
  #scratch() {
    const [address, x, y, spare] = (this.#integers ??= this.#words());
    return { address, x, y, spare };
  }
  #scratchWide() {
    const wide = () => super.local(Type.I64);
    const [x, y, spare] = (this.#wides ??= [wide(), wide(), wide()]);
    return { x, y, spare };
  }
  /** Pops a vector into the locals of operand `k`. */
  #pop(k: number): Words {
    const words = this.#operand(k);
    for (const word of [...words].reverse()) this.set(word);
    return words;
  }

  #constant(opcode: number, bytes: readonly number[]): this | undefined {
    const { x } = this.#scratch();
    const repeat = (multiplier: number, mask: number) => {
      this.i32(mask).op(Op.I32And).i32(multiplier).op(Op.I32Mul).set(x);
      for (let k = 0; k < VectorWords; k++) this.get(x);
      return this;
    };
    switch (opcode) {
      case Simd.Const:
        for (let at = 0; at < VectorBytes; at += WordBytes)
          this.i32(
            bytes
              .slice(at, at + WordBytes)
              .reduce((word, byte, k) => word | (byte << (ByteBits * k)), 0),
          );
        return this;
      case Simd.I8Splat:
        return repeat(Repeat.Bytes, Repeat.ByteMask);
      case Simd.I16Splat:
        return repeat(Repeat.Halves, Repeat.HalfMask);
      case Simd.I32Splat:
        this.set(x);
        return this.get(x).get(x).get(x).get(x);
      case Simd.I64Splat: {
        const wide = this.#scratchWide().x;
        this.set(wide);
        for (let k = 0; k < Wides; k++) splitWide(this, wide);
        return this;
      }
      default:
        return undefined;
    }
  }
  #lane(opcode: number, [index = 0]: readonly number[]): this | undefined {
    if (opcode === Simd.I32Extract) return this.get(this.#pop(0)[index] ?? 0);
    if (opcode !== Simd.I32Replace) return undefined;
    const { x } = this.#scratch();
    this.set(x);
    this.#pop(0).forEach((word, k) => this.get(k === index ? x : word));
    return this;
  }

  #bitwise(opcode: number, lanes: readonly number[]): this {
    const not = () => this.i32(-1).op(Op.I32Xor);
    if (opcode === Simd.Not) {
      for (const word of this.#pop(0)) {
        this.get(word);
        not();
      }
      return this;
    }
    if (opcode === Simd.I8Popcount) {
      populationCount(this, this.#pop(0));
      return this;
    }
    const mask = opcode === Simd.Select ? this.#pop(MaskOperand) : undefined,
      b = this.#pop(1),
      a = this.#pop(0);
    if (opcode === Simd.Shuffle) shuffleBytes(this, lanes, [...a, ...b]);
    else if (opcode === Simd.Swizzle) {
      const { x: low, y: high } = this.#scratchWide();
      swizzleBytes(this, a, b, { low, high, index: this.#scratch().x });
    } else if (opcode === Simd.I16MultiplyHighRound)
      multiplyHighRounded(this, a, b, this.#scratch().x);
    else this.#words32(opcode, a, b, mask);
    return this;
  }
  #words32(opcode: number, a: Words, b: Words, mask: Words | undefined): void {
    a.forEach((word, k) => {
      const other = b[k] ?? 0;
      if (mask) {
        // b ^ ((a ^ b) & mask)
        this.get(word)
          .get(other)
          .op(Op.I32Xor)
          .get(mask[k] ?? 0)
          .op(Op.I32And);
        this.get(other).op(Op.I32Xor);
        return;
      }
      this.get(word).get(other);
      if (opcode === Simd.AndNot) this.i32(-1).op(Op.I32Xor);
      this.op(bitOperation(opcode));
    });
  }
  /** Sets `target` to element `index` of `words`, extended to an i64 with `wide`. */
  #load(
    operation: ElementOperation,
    words: readonly number[],
    index: number,
    target: number,
    wide: boolean,
  ): void {
    const { from } = operation,
      unsigned = readsUnsigned(operation);
    if (from === WideBits) {
      joinWide(this, words[Wides * index] ?? 0, words[Wides * index + 1] ?? 0).set(target);
      return;
    }
    const perWord = WordBits / from;
    readElement(this, words[Math.floor(index / perWord)] ?? 0, from, index % perWord, unsigned);
    if (wide) this.op(unsigned ? Op.I64ExtendI32U : Op.I64ExtendI32S);
    this.set(target);
  }
  #elements(operation: ElementOperation): this {
    const { address: amount, ...narrow } = this.#scratch(),
      wide = operation.to === WideBits,
      locals = { amount, ...(wide ? this.#scratchWide() : narrow) };
    if (takesAmount(operation)) this.set(amount);
    const b = takesPair(operation) ? this.#pop(1) : undefined,
      a = this.#pop(0),
      sources = joinsHalves(operation) ? [...a, ...(b ?? [])] : a;
    const element = (index: number) => {
      const folds = foldsPairs(operation);
      this.#load(operation, sources, folds ? Pair * index : index, locals.x, wide);
      if (folds) this.#load(operation, a, Pair * index + 1, locals.y, wide);
      else if (b && sources === a) this.#load(operation, b, index, locals.y, wide);
      emitElement(this, operation, locals);
    };
    if (wide)
      for (let k = 0; k < Wides; k++) {
        element(k);
        this.set(locals.spare);
        splitWide(this, locals.spare);
      }
    else {
      const perWord = WordBits / operation.to;
      for (let w = 0; w < VectorWords; w++)
        pack(this, operation.to, (k) => element(perWord * w + k));
    }
    return this;
  }
}
function bitOperation(opcode: number): number {
  if (opcode === Simd.And || opcode === Simd.AndNot) return Op.I32And;
  if (opcode === Simd.Or) return Op.I32Or;
  if (opcode === Simd.Xor) return Op.I32Xor;
  throw new RangeError("No scalar form of SIMD operation " + opcode);
}
