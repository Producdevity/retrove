import { guest, hostAt, reg } from "./emit-access";
import { Lanes, Word } from "./emit-constants";
import { getLane, setLane } from "./emit-float";
import { postIndex } from "./emit-simd-memory";
import { bytes, gather, scatter, VectorBytes } from "./emit-simd128";
import { emitUnsupported } from "./emit-state";
import type { Emitter } from "./emitter";
import { AccessBytes, Register, type InstructionOf } from "./instruction";
import { doubleLanes } from "./lanes";
import { Op } from "./wasm-opcodes";
import { Simd } from "./wasm-simd";

const DoubleBytes = 8;
const Temp = { First: 0, Second: 1, Result: 2 } as const;
const Loads = { 1: Op.I32Load8U, 2: Op.I32Load16U, 4: Op.I32Load } as const;
const Stores = { 1: Op.I32Store8, 2: Op.I32Store16, 4: Op.I32Store } as const;
const isAccess = (bytes: number): bytes is keyof typeof Loads =>
  bytes === AccessBytes.Byte || bytes === AccessBytes.Half || bytes === AccessBytes.Word;

/** The register list position and byte of each memory byte of the transfer. */
function memoryOrder(i: InstructionOf<"vsstructures">): number[] {
  const order: number[] = [];
  for (let r = 0; r < i.repeat; r++)
    for (let element = 0; element < DoubleBytes / i.bytes; element++)
      for (let s = 0; s < i.count; s++)
        for (let byte = 0; byte < i.bytes; byte++)
          order.push((s * i.repeat + r) * DoubleBytes + element * i.bytes + byte);
  return order;
}

/** VLD2-VLD4 and VST2-VST4: whole registers, so one shuffle per pair of registers reorders the bytes. */
export function emitSimdStructures(e: Emitter, pc: number, i: InstructionOf<"vsstructures">): void {
  const { c } = e,
    [base] = e.t,
    registers = Array.from(
      { length: i.count * i.repeat },
      (_, k) => i.d + Math.floor(k / i.repeat) * i.step + (k % i.repeat),
    ),
    size = registers.length * DoubleBytes;
  if (i.rn === Register.PC || registers.some((d) => d >= Lanes.DoubleRegisters))
    return emitUnsupported(e, pc);
  const lanes = registers.flatMap((d) => doubleLanes(d)),
    order = memoryOrder(i),
    first = e.vector(Temp.First),
    second = e.vector(Temp.Second),
    result = e.vector(Temp.Result),
    halves = size > VectorBytes ? [first, second] : [first];
  const shuffled = (half: number, map: readonly number[]) => {
    c.get(first).get(halves.at(-1) ?? first);
    c.simd(Simd.Shuffle, ...bytes((byte) => map[half * VectorBytes + byte] ?? 0));
  };
  reg(e, i.rn, pc);
  c.set(base);
  if (i.load) {
    halves.forEach((target, half) => {
      hostAt(e, base, half * VectorBytes);
      const whole = size >= (half + 1) * VectorBytes;
      c.simdMemory(whole ? Simd.Load : Simd.Load64Zero).set(target);
    });
    const inverse: number[] = [];
    order.forEach((source, byte) => (inverse[source] = byte));
    halves.forEach((_, half) => {
      shuffled(half, inverse);
      scatter(e, lanes.slice(half * Lanes.PerQuad, (half + 1) * Lanes.PerQuad), result);
    });
  } else {
    halves.forEach((target, half) =>
      gather(e, lanes.slice(half * Lanes.PerQuad, (half + 1) * Lanes.PerQuad), target),
    );
    halves.forEach((_, half) => {
      shuffled(half, order);
      c.set(result);
      const words = Math.min(Lanes.PerQuad, lanes.length - half * Lanes.PerQuad);
      for (let word = 0; word < words; word++) {
        hostAt(e, base, half * VectorBytes + word * Word.Bytes);
        c.get(result).simd(Simd.I32Extract, word);
        guest(e, Op.I32Store);
      }
    });
  }
  postIndex(e, pc, base, i.rn, i.rm, size);
}

const inList = (i: InstructionOf<"vslane" | "vsall">, registers = 1): boolean =>
  i.rn !== Register.PC && i.d + (i.count - 1) * i.step + registers <= Lanes.DoubleRegisters;

/** VLD1-VLD4 and VST1-VST4 of one structure from or to one lane. */
export function emitSimdLane(e: Emitter, pc: number, i: InstructionOf<"vslane">): void {
  const { c } = e,
    [base] = e.t,
    perLane = Word.Bytes / i.bytes,
    shift = (i.index % perLane) * i.bytes * Word.ByteBits,
    mask = i.bytes === Word.Bytes ? -1 : (1 << (i.bytes * Word.ByteBits)) - 1;
  if (!inList(i) || !isAccess(i.bytes)) return emitUnsupported(e, pc);
  reg(e, i.rn, pc);
  c.set(base);
  for (let s = 0; s < i.count; s++) {
    const lane = Lanes.PerDouble * (i.d + s * i.step) + Math.floor(i.index / perLane);
    hostAt(e, base, s * i.bytes);
    if (i.load) {
      guest(e, Loads[i.bytes]);
      if (mask !== -1) {
        c.i32(shift).op(Op.I32Shl);
        getLane(e, lane);
        c.i32(~(mask << shift)).op(Op.I32And, Op.I32Or);
      }
      setLane(e, lane);
    } else {
      getLane(e, lane);
      if (shift) c.i32(shift).op(Op.I32ShrU);
      guest(e, Stores[i.bytes]);
    }
  }
  postIndex(e, pc, base, i.rn, i.rm, i.count * i.bytes);
}

/** Multiplier that copies a low element into every element of a word. */
const Replicate = { 1: 0x01010101, 2: 0x00010001, 4: 1 } as const;

/** VLD1-VLD4 of one structure to every lane. */
export function emitSimdAllLanes(e: Emitter, pc: number, i: InstructionOf<"vsall">): void {
  const { c } = e,
    [base, word] = e.t;
  if (!inList(i, i.registers) || !isAccess(i.bytes)) return emitUnsupported(e, pc);
  reg(e, i.rn, pc);
  c.set(base);
  for (let s = 0; s < i.count; s++) {
    hostAt(e, base, s * i.bytes);
    guest(e, Loads[i.bytes]);
    c.i32(Replicate[i.bytes]).op(Op.I32Mul).set(word);
    for (const lane of doubleLanes(i.d + s * i.step, i.registers)) {
      c.get(word);
      setLane(e, lane);
    }
  }
  postIndex(e, pc, base, i.rn, i.rm, i.count * i.bytes);
}
