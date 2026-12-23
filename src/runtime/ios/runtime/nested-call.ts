import type { GuestRunner } from "./guest-runner";
import { STACK_LEVELS } from "./stack-levels";

const Register = { High: 1, Sp: 13 } as const;
const WORD_BYTES = 4;
const STACK_ALIGNMENT = 16;
const MIN_NESTED_FRAME = 32;
const HIGH_WORD_SHIFT = 32n;

/** Runs guest code on the current thread's stack; `wide` asks for the r1:r0 result. */
export interface RuntimeCall {
  (entry: number, args: readonly number[]): Promise<number>;
  (entry: number, args: readonly number[], wide?: boolean): Promise<number | bigint>;
}

/** The stack pointer of a guest function called with `args` below the frame of the code that is running. */
export function nestedStack(
  { cpu, threads }: Pick<GuestRunner, "cpu" | "threads">,
  args: readonly number[],
): number {
  const room = Math.max(MIN_NESTED_FRAME, args.length * WORD_BYTES),
    stack = Math.floor((cpu.getReg(Register.Sp) - room) / STACK_ALIGNMENT) * STACK_ALIGNMENT;
  if (stack < threads.stackBottom) throw Error("Guest stack exhausted");
  return stack;
}
/** Calls guest code on the current thread's stack below the caller's frame, then restores the caller. */
export function nestedCall(runner: GuestRunner): RuntimeCall {
  let levels = 0;
  function nested(entry: number, args: readonly number[]): Promise<number>;
  function nested(entry: number, args: readonly number[], wide?: boolean): Promise<number | bigint>;
  function nested(entry: number, args: readonly number[], wide = false): Promise<number | bigint> {
    if (levels >= STACK_LEVELS) return Promise.resolve().then(() => nested(entry, args, wide));
    levels++;
    try {
      return run(entry, args, wide);
    } finally {
      levels--;
    }
  }
  async function run(
    entry: number,
    args: readonly number[],
    wide: boolean,
  ): Promise<number | bigint> {
    const { cpu, threads } = runner,
      stack = nestedStack(runner, args),
      state = cpu.saveState(),
      thread = threads.control.callback();
    try {
      const lo = await runner.call(entry, args, false, stack);
      return wide ? (BigInt(cpu.getReg(Register.High)) << HIGH_WORD_SHIFT) | BigInt(lo) : lo;
    } finally {
      threads.control.returned(thread);
      cpu.restoreState(state);
      cpu.freeState(state);
    }
  }
  return nested;
}
