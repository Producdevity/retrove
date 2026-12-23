import type { ExecutionBudget } from "../execution-budget";
import { OwnCpu, type OwnCpuOptions } from "./own-cpu";
import type { TrapHandler } from "./traps";
import type { SavedState } from "./guest-state";
import type { HostHandler } from "../translation/host-calls";

type RunLimits = { until?: number; count?: number; translatingMs?: number };
type Saved = { readonly translated: SavedState; readonly threadPointer: number };

/**
 * The own CPU as the plain object the runtime expects: it passes methods around detached from
 * the object, which class methods with private state do not survive.
 */
export function ownCpuObject(budget: ExecutionBudget, options: OwnCpuOptions) {
  const own = new OwnCpu(budget, options);
  const cpu = {
    method: "translated",
    get budget() {
      return own.budget;
    },
    get compiler() {
      return own.compiler;
    },
    get translation() {
      return own.translation;
    },
    get mappedBytes() {
      return own.mappedBytes;
    },
    get executedMilliseconds() {
      return own.executedMilliseconds;
    },
    get interpretedMilliseconds() {
      return own.interpretedMilliseconds;
    },
    set threadPointer(address: number) {
      own.threadPointer = address;
    },
    set hostHandler(handler: HostHandler | undefined) {
      own.hostHandler = handler;
    },
    get cpsr() {
      return own.cpsr;
    },
    set cpsr(value: number) {
      own.cpsr = value;
    },
    get nextPC() {
      return own.nextPC;
    },
    map: (address: number, size: number, permissions?: number) =>
      own.map(address, size, permissions),
    unmap: (address: number, size: number) => own.unmap(address, size),
    protect: (address: number, size: number, permissions: number) =>
      own.protect(address, size, permissions),
    write: (address: number, bytes: Uint8Array | ArrayLike<number>) => own.write(address, bytes),
    read: (address: number, length: number) => own.read(address, length),
    read32: (address: number) => own.read32(address),
    write32: (address: number, value: number) => own.atomics.write32(address, value),
    fill: (address: number, value: number, size: number) => own.atomics.fill(address, value, size),
    move: (target: number, source: number, size: number) => own.atomics.move(target, source, size),
    stringLength: (address: number, limit: number) => own.atomics.stringLength(address, limit),
    peek: (address: number, size: number) => own.atomics.peek(address, size),
    get sharedMemory() {
      return own.sharedMemory;
    },
    get workers() {
      return own.workers;
    },
    compareExchange32: (address: number, expected: number, replacement: number) =>
      own.atomics.compareExchange32(address, expected, replacement),
    add32: (address: number, delta: number) => own.atomics.add32(address, delta),
    store32: (address: number, value: number) => own.atomics.store32(address, value),
    compareExchange64: (address: number, expected: bigint, replacement: bigint) =>
      own.atomics.compareExchange64(address, expected, replacement),
    getReg: (register: number) => own.getReg(register),
    setReg: (register: number, value: number) => own.setReg(register, value),
    readVfp: () => own.state.vfp,
    writeVfp: (words: Uint32Array) => own.state.writeVfp(words),
    leaveBlock: () => own.state.leaveBlock(),
    branch: (target: number) => own.branch(target),
    trap: (address: number, fn: TrapHandler) => own.trap(address, fn),
    trapRange: (first: number, last: number, fn: TrapHandler) => own.trapRange(first, last, fn),
    run: (startPC?: number, limits?: RunLimits) => own.run(startPC, limits),
    endSlice: () => own.view.setInt32(own.layout.budget, 0, true),
    saveState: () => own.saveState(),
    restoreState: (saved: Saved) => own.restoreState(saved),
    freeState: (saved: Saved) => own.freeState(saved),
    close: () => own.close(),
  };
  own.facade = cpu;
  return cpu;
}
