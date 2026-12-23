import { guest, host, hostAt, reg } from "./emit-access";
import type { Emitter } from "./emitter";
import { AccessBytes, type InstructionOf } from "./instruction";
import { stateOffset } from "./layout";
import { Atomic, Op } from "./wasm-opcodes";

const Bit = { N: 31, Z: 30, C: 29, V: 28, Q: 27, Ge: 16 } as const;
const UserMode = 0x10;
const GeMask = 0xf;
/** Log2 of the alignment atomic word accesses state. */
const WordAlignment = 2;

const flagBits = (e: Emitter) =>
  [
    [e.flags.n, Bit.N],
    [e.flags.z, Bit.Z],
    [e.flags.c, Bit.C],
    [e.flags.v, Bit.V],
  ] as const;

/** MRS: the user-mode CPSR, whose execution state bits read as zero. */
export function emitStatusRead(e: Emitter, i: InstructionOf<"mrs">): void {
  const { c, L } = e;
  c.i32(UserMode);
  for (const [local, shift] of flagBits(e)) c.get(local).i32(shift).op(Op.I32Shl, Op.I32Or);
  for (const [field, shift] of [
    [L.q, Bit.Q],
    [L.ge, Bit.Ge],
  ] as const)
    c.state().memory(Op.I32Load, stateOffset(L, field)).i32(shift).op(Op.I32Shl, Op.I32Or);
  c.set(e.register(i.rd));
}

/** MSR of the fields user mode can change. */
export function emitStatusSet(e: Emitter, pc: number, i: InstructionOf<"msr">): void {
  const { c, L } = e,
    [value] = e.t;
  if (i.operand.kind === "imm") c.i32(i.operand.value);
  else reg(e, i.operand.rm, pc);
  c.set(value);
  const part = (shift: number, mask: number) =>
    c.get(value).i32(shift).op(Op.I32ShrU).i32(mask).op(Op.I32And);
  if (i.flags) {
    for (const [local, shift] of flagBits(e)) part(shift, 1).set(local);
    c.state();
    part(Bit.Q, 1).memory(Op.I32Store, stateOffset(L, L.q));
  }
  if (i.ge) {
    c.state();
    part(Bit.Ge, GeMask).memory(Op.I32Store, stateOffset(L, L.ge));
  }
}

/** SWP and SWPB: an atomic exchange on shared memory, a load and a store otherwise. */
export function emitSwap(e: Emitter, pc: number, i: InstructionOf<"swap">): void {
  const { c } = e,
    [address, loaded] = e.t,
    byte = i.size === AccessBytes.Byte;
  reg(e, i.rn, pc);
  if (e.input.shared) {
    host(e);
    reg(e, i.rm, pc);
    c.atomic(byte ? Atomic.I32Exchange8U : Atomic.I32Exchange, byte ? 0 : WordAlignment);
    c.set(e.register(i.rd));
    return;
  }
  c.set(address);
  hostAt(e, address, 0);
  guest(e, byte ? Op.I32Load8U : Op.I32Load);
  c.set(loaded);
  hostAt(e, address, 0);
  reg(e, i.rm, pc);
  guest(e, byte ? Op.I32Store8 : Op.I32Store);
  c.get(loaded).set(e.register(i.rd));
}
