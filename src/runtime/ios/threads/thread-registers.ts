import { ItBits } from "../../cpu/translation/guest-it";
import type { ThreadTable } from "./thread-table";
import { endingBy } from "./timed-wait";
import type { GuestThread, SpawnedThread, ThreadCpu, WaitPoll } from "./thread-types";

const GENERAL_REGISTERS = 13;
const Register = { Sp: 13, Lr: 14, Pc: 15 } as const;
const THUMB = 0x20;

/** The PC with the Thumb bit, as code addresses carry it. */
export function programCounter(cpu: Pick<ThreadCpu, "getReg" | "cpsr">): number {
  return (cpu.getReg(Register.Pc) | (cpu.cpsr & THUMB ? 1 : 0)) >>> 0;
}
export function setProgramCounter(cpu: Pick<ThreadCpu, "setReg">, pc: number): void {
  cpu.setReg(Register.Pc, pc);
}

/** Forgets the IT block the interrupted code is in, for a function that starts in its registers. */
export function leaveBlock(cpu: Pick<ThreadCpu, "cpsr">): void {
  const { cpsr } = cpu;
  if (cpsr & ItBits.CpsrMask) cpu.cpsr = (cpsr & ~ItBits.CpsrMask) >>> 0;
}

/**
 * Where each thread's registers are: in the main CPU, saved while other threads use it, in a
 * worker thread's state block, or kept with a thread that waits for its turn.
 */
export class ThreadRegisters {
  /** The thread whose registers the CPU holds; none between turns. */
  #loaded: GuestThread | undefined;
  readonly #parked = new Map<GuestThread, unknown>();
  constructor(
    private readonly cpu: ThreadCpu,
    private readonly table: ThreadTable,
    private readonly returnAddress: number,
  ) {
    this.#loaded = table.main;
  }
  /** Keeps the loaded thread's registers while the CPU runs others; the result loads them again. */
  park(): () => void {
    const thread = this.#loaded;
    if (!thread) throw new Error("No guest thread's registers are loaded");
    this.#parked.set(thread, this.cpu.saveState());
    return () => {
      const state = this.#parked.get(thread);
      this.#parked.delete(thread);
      this.#restore(state);
      this.#loaded = thread;
    };
  }
  /** Whether the thread's registers are the main CPU's to keep, and no worker's. */
  owns(thread: GuestThread): boolean {
    return thread === this.#loaded || this.#parked.has(thread);
  }
  /** Says that a worker thread's registers are in the CPU while its host call runs. */
  adopted(thread: SpawnedThread): void {
    this.#loaded = thread;
  }
  /** Keeps the registers of a thread whose host call waits in guest code, to `enter` it later. */
  pause(thread: SpawnedThread): void {
    this.#parked.set(thread, this.cpu.saveState());
    this.#loaded = undefined;
  }
  /** Loads the thread's saved registers, or its start routine's on its first turn. */
  enter(thread: SpawnedThread): void {
    this.#loaded = thread;
    this.#load(thread);
  }
  /** Keeps the registers of a thread whose turn ends. */
  leave(thread: SpawnedThread): void {
    if (!thread.done) thread.state = this.cpu.saveState();
    this.#loaded = undefined;
  }
  #restore(state: unknown): void {
    this.cpu.restoreState(state);
    this.cpu.freeState(state);
  }
  #load(thread: SpawnedThread): void {
    const { cpu } = this,
      state = this.#parked.get(thread) ?? thread.state;
    if (state !== undefined) {
      const { resume } = thread;
      thread.state = undefined;
      this.#parked.delete(thread);
      this.#restore(state);
      thread.resume = undefined;
      if (resume !== undefined) cpu.setReg(0, resume);
      return;
    }
    cpu.threadPointer = thread.pointer;
    leaveBlock(cpu);
    for (let i = 0; i < GENERAL_REGISTERS; i++) cpu.setReg(i, 0);
    thread.args.forEach((value, i) => cpu.setReg(i, value));
    cpu.setReg(Register.Sp, thread.sp);
    cpu.setReg(Register.Lr, this.returnAddress);
  }
  /** Ends a wait with what r0 holds by then, which others may still set. */
  settled(thread: GuestThread): WaitPoll {
    return endingBy(() => this.access(thread, () => this.cpu.getReg(0)), performance.now());
  }
  /**
   * Runs `body` with the registers of a thread that stands still in the CPU, the PC included, and
   * keeps what it changes. Undefined when the thread's registers are gone.
   */
  access<T>(thread: GuestThread, body: () => T): T | undefined {
    if (thread === this.#loaded) return body();
    const spawned = this.table.workers.get(thread.id);
    if (!this.#parked.has(thread) && (!spawned || spawned.done)) return undefined;
    const outer = this.cpu.saveState();
    try {
      return this.#visit(thread, spawned, body);
    } finally {
      this.#restore(outer);
    }
  }
  #visit<T>(thread: GuestThread, spawned: SpawnedThread | undefined, body: () => T): T {
    const { cpu } = this;
    if (this.#parked.has(thread)) {
      if (spawned) this.#load(spawned);
      else this.#restore(this.#parked.get(thread));
      const result = body();
      this.#parked.set(thread, cpu.saveState());
      return result;
    }
    if (!spawned) throw new Error("Unknown guest thread");
    if (spawned.remote) return spawned.remote.visit(body, () => programCounter(cpu));
    this.#load(spawned);
    setProgramCounter(cpu, spawned.pc);
    const result = body();
    spawned.pc = programCounter(cpu);
    spawned.state = cpu.saveState();
    return result;
  }
}
