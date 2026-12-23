import { read32, write32 } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import { GuestProcess } from "../../platform";
import {
  readThreadState,
  THREAD_STATE_WORDS,
  VFP_STATE_WORDS,
  writeThreadState,
} from "../../threads/thread-state";
import type { ThreadCpu } from "../../threads/thread-types";

const Register = { Info: 1, Context: 2, Sp: 13, Lr: 14, Pc: 15 } as const;
const THUMB = 0x20;
/** CPSR bits a handler starts without: the IT state and Thumb, which its address decides. */
const ENTRY_STATUS_CLEAR = 0x0600_fc20;
const STACK_ALIGNMENT = 16;
const MOBILE_USER = 501;
/** siginfo_t on 32-bit Darwin. */
const Info = { Signal: 0, Code: 8, Pid: 12, Uid: 16, Address: 24, Bytes: 64 } as const;
/** ucontext_t: the stack in use, the signal mask, the alternate stack and the machine context. */
const Context = {
  OnStack: 0,
  Mask: 4,
  StackAddress: 8,
  StackBytes: 12,
  MachineBytes: 24,
  Machine: 28,
  Bytes: 32,
} as const;
const EXCEPTION_WORDS = 3;
/** mcontext_t: arm_exception_state, arm_thread_state and arm_vfp_state. */
const Machine = {
  Exception: 0,
  Thread: EXCEPTION_WORDS * WORD_BYTES,
  Vfp: (EXCEPTION_WORDS + THREAD_STATE_WORDS) * WORD_BYTES,
  Bytes: (EXCEPTION_WORDS + THREAD_STATE_WORDS + VFP_STATE_WORDS) * WORD_BYTES,
} as const;
const FRAME_BYTES = Info.Bytes + Context.Bytes + Machine.Bytes;
const USER_CODE = 0x10001;

/** Why a signal comes: who sent it, or the exception behind a fault. */
export interface SignalCause {
  readonly code: number;
  readonly address: number;
  /** arm_exception_state: the exception, the fault status and the fault address. */
  readonly exception: readonly [number, number, number];
}
export const SENT: SignalCause = { code: USER_CODE, address: 0, exception: [0, 0, 0] };

export interface HandlerEntry {
  readonly number: number;
  readonly handler: number;
  /** Where the interrupted code goes on. */
  readonly pc: number;
  readonly mask: number;
  readonly cause: SignalCause;
  /** Where the handler returns to. */
  readonly returnAddress: number;
  /** The alternate stack to start on; without it the handler runs below the interrupted code. */
  readonly stack?: { readonly address: number; readonly size: number } | undefined;
}

/**
 * Puts what the kernel puts on a handler's stack there and starts the handler in the CPU: the
 * siginfo_t, and the interrupted registers, which the handler can change. Returns the frame's address.
 */
export function enterHandler(cpu: ThreadCpu, entry: HandlerEntry): number {
  const state = readThreadState(cpu),
    { stack, handler } = entry,
    top = stack ? stack.address + stack.size : (state[Register.Sp] ?? 0),
    info = Math.floor((top - FRAME_BYTES) / STACK_ALIGNMENT) * STACK_ALIGNMENT,
    context = info + Info.Bytes,
    machine = context + Context.Bytes;
  state[Register.Pc] = (entry.pc & ~1) >>> 0;
  state[THREAD_STATE_WORDS - 1] = ((cpu.cpsr & ~THUMB) | (entry.pc & 1 ? THUMB : 0)) >>> 0;
  cpu.write(info, new Uint8Array(FRAME_BYTES));
  const word = (address: number, value: number): void => write32(cpu, address, value);
  word(info + Info.Signal, entry.number);
  word(info + Info.Code, entry.cause.code);
  word(info + Info.Address, entry.cause.address);
  if (entry.cause === SENT) {
    word(info + Info.Pid, GuestProcess.Identifier);
    word(info + Info.Uid, MOBILE_USER);
  }
  word(context + Context.OnStack, stack ? 1 : 0);
  word(context + Context.Mask, entry.mask);
  word(context + Context.StackAddress, stack?.address ?? 0);
  word(context + Context.StackBytes, stack?.size ?? 0);
  word(context + Context.MachineBytes, Machine.Bytes);
  word(context + Context.Machine, machine);
  writeWords(cpu, machine + Machine.Exception, entry.cause.exception);
  writeWords(cpu, machine + Machine.Thread, state);
  writeWords(cpu, machine + Machine.Vfp, cpu.readVfp());
  cpu.cpsr = ((cpu.cpsr & ~ENTRY_STATUS_CLEAR) | (handler & 1 ? THUMB : 0)) >>> 0;
  cpu.setReg(0, entry.number);
  cpu.setReg(Register.Info, info);
  cpu.setReg(Register.Context, context);
  cpu.setReg(Register.Sp, info);
  cpu.setReg(Register.Lr, entry.returnAddress);
  return info;
}

/** Loads the registers a returning handler left in its frame; where the thread goes on, and its mask. */
export function leaveHandler(cpu: ThreadCpu, frame: number): { pc: number; mask: number } {
  const context = frame + Info.Bytes,
    machine = read32(cpu, context + Context.Machine),
    state = readWords(cpu, machine + Machine.Thread, THREAD_STATE_WORDS);
  cpu.writeVfp(readWords(cpu, machine + Machine.Vfp, VFP_STATE_WORDS));
  return { pc: writeThreadState(cpu, state), mask: read32(cpu, context + Context.Mask) };
}

export function writeWords(cpu: ThreadCpu, address: number, words: ArrayLike<number>): void {
  const bytes = new Uint8Array(words.length * WORD_BYTES);
  new Uint32Array(bytes.buffer).set(words);
  cpu.write(address, bytes);
}
export function readWords(cpu: ThreadCpu, address: number, count: number): Uint32Array {
  return new Uint32Array(cpu.read(address, count * WORD_BYTES).slice().buffer);
}
