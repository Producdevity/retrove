import { programCounter, setProgramCounter } from "./thread-registers";
import type { ThreadCpu } from "./thread-types";

const Register = { Pc: 15 } as const;
const THUMB = 0x20;
/** CPSR bits outside the flags, IT state, GE bits, endianness and Thumb: the kernel keeps user mode. */
const USER_STATUS = 0xfe0f_fe20;
const USER_MODE = 0x10;

/** arm_thread_state_t: r0 to r12, sp, lr, pc and the CPSR. */
export const THREAD_STATE_WORDS = 17;
export const VFP_STATE_WORDS = 65;

export function readThreadState(cpu: ThreadCpu): Uint32Array {
  const words = Uint32Array.from({ length: THREAD_STATE_WORDS }, (_, n) =>
    n < THREAD_STATE_WORDS - 1 ? cpu.getReg(n) : cpu.cpsr,
  );
  words[Register.Pc] = programCounter(cpu) & ~1;
  return words;
}
/** Loads a thread's core registers; an odd PC means Thumb, as the CPSR bit does. Returns the PC. */
export function writeThreadState(cpu: ThreadCpu, words: Uint32Array): number {
  const pc = words[Register.Pc] ?? 0,
    status = words[THREAD_STATE_WORDS - 1] ?? 0,
    thumb = (status & THUMB) !== 0 || (pc & 1) !== 0;
  cpu.cpsr = ((status & USER_STATUS) | USER_MODE | (thumb ? THUMB : 0)) >>> 0;
  words.subarray(0, Register.Pc).forEach((value, n) => cpu.setReg(n, value));
  const next = ((pc & ~1) | (thumb ? 1 : 0)) >>> 0;
  setProgramCounter(cpu, next);
  return next;
}
