import { expect } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { ExecutionBudget } from "../../cpu/execution-budget";
import { Heap, read32 } from "../../memory/guest-memory";
import { darwinAlgorithms } from "./darwin-algorithms";
import { darwinSystem } from "./darwin-system";
import { anonymousMappings, virtualMemoryImports } from "./vm";
import { posixImports } from "./system/posix-imports";

const MAIN_THREAD = 1;
const WORD = 4;
const STANDARD_DESCRIPTORS = 3;
const DOUBLE = 8;
const TOLERANCE = 1e-10;

export async function fixture() {
  const cpu = await createCPU({ budget: ExecutionBudget.Blocks });
  const heap = new Heap(cpu);
  const errno = heap.zero(WORD);
  const calls: [number, number[]][] = [];
  const guest = new Map<number, (args: number[]) => number>();
  const callGuest = (target: number, args: number[]): Promise<number> => {
    calls.push([target, args]);
    return Promise.resolve(guest.get(target)?.(args) ?? 0);
  };
  type Host = (a: (n: number) => number) => unknown;
  const table = new Map<string, Host>(
    Object.entries<Host>({
      ...darwinSystem(cpu, heap, () => errno),
      ...darwinAlgorithms(cpu, callGuest),
      ...posixImports({
        cpu,
        heap,
        errno: () => errno,
        callGuest,
        threadID: () => MAIN_THREAD,
        threadExists: (id) => id === MAIN_THREAD,
        descriptorExists: (fd) => fd < STANDARD_DESCRIPTORS,
        programName: "Game",
        mappings: anonymousMappings(virtualMemoryImports(cpu, () => errno)),
      }),
    }),
  );
  const call = async (name: string, ...args: number[]): Promise<number> => {
    const fn = table.get(name);
    if (!fn) throw new Error(`missing ${name}`);
    const result = await fn((index: number) => args[index] ?? 0);
    if (typeof result === "bigint") return Number(result);
    return typeof result === "number" ? result : 0;
  };
  const wide = async (name: string, ...args: number[]): Promise<number> => {
    const fn = table.get(name);
    if (!fn) throw new Error(`missing ${name}`);
    const result = await fn((index: number) => args[index] ?? 0);
    if (typeof result !== "bigint") throw new Error(`${name} did not return a double`);
    return new DataView(BigInt64Array.of(result).buffer).getFloat64(0, true);
  };
  const floatPair = async (name: string, ...args: number[]): Promise<[number, number]> => {
    const fn = table.get(name);
    if (!fn) throw new Error(`missing ${name}`);
    const result = await fn((index: number) => args[index] ?? 0);
    if (typeof result !== "bigint") throw new Error(`${name} did not return two words`);
    const halves = new Float32Array(BigInt64Array.of(result).buffer);
    return [halves[0] ?? Number.NaN, halves[1] ?? Number.NaN];
  };
  const error = (): number => read32(cpu, errno);
  const text = (value: string): number => heap.string(value);
  return { cpu, heap, errno, error, call, wide, floatPair, calls, guest, text };
}

export const words = (value: number): number[] => {
  const view = new DataView(new ArrayBuffer(DOUBLE));
  view.setFloat64(0, value, true);
  return [view.getUint32(0, true), view.getUint32(WORD, true)];
};
export const near = (actual: number, expected: number): void => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(
    TOLERANCE * Math.max(1, Math.abs(expected)),
  );
};
