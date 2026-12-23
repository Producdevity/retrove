import { afterEach, expect, test, vi } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { Heap } from "../../memory/guest-memory";
import type { Step } from "./thread-types";
import { threadImports } from "./threads";

const RETURN = 0x2000;
const nested = () => Promise.reject(new Error("no nested calls"));
afterEach(() => vi.useRealTimers());

async function scheduler() {
  const cpu = await createCPU();
  cpu.map(RETURN, 4096, 5);
  return { cpu, threads: threadImports(cpu, new Heap(cpu), RETURN) };
}

test("polls a waiting thread in every round and runs it only once its wait has a value", async () => {
  const { cpu, threads } = await scheduler();
  let polls = 0,
    others = 0;
  const seen: number[][] = [];
  const waiter = threads.spawnDetached(0x1000, []);
  threads.spawnDetached(0x1100, []);
  const step: Step = (pc) => {
    if (pc === 0x1100) return ++others < 6 ? { pc, budget: true } : { done: true, value: 0 };
    seen.push([threads.funcs._pthread_self(), cpu.getReg(0)]);
    if (pc === 0x1004) return { done: true, value: 0 };
    return {
      pc: 0x1004,
      wait: () => {
        expect(threads.funcs._pthread_self()).toBe(waiter);
        return ++polls < 4 ? undefined : 7;
      },
    };
  };
  await threads.advance(step, nested, 1000);
  expect(threads.funcs._pthread_self()).toBe(1);
  expect(seen).toEqual([
    [waiter, 0],
    [waiter, 7],
  ]);
  expect(polls).toBe(4);
  expect(others).toBe(6);
  expect(threads.running()).toBe(false);
  threads.close();
});

test("makes no promise while every thread waits and leaves the caller's registers alone", async () => {
  const { cpu, threads } = await scheduler();
  let ready = false;
  const steps: number[] = [];
  const step: Step = (pc) => {
    steps.push(pc);
    if (pc !== 0x1000) return { done: true, value: 0 };
    return { pc: 0x1004, wait: () => (ready ? 0 : undefined) };
  };
  expect(threads.advance(step, nested)).toBeUndefined();
  threads.spawnDetached(0x1000, []);
  cpu.setReg(4, 0x1234);
  await threads.advance(step, nested);
  expect(threads.advance(step, nested)).toBeUndefined();
  expect(steps).toEqual([0x1000]);
  ready = true;
  await threads.advance(step, nested);
  expect(steps).toEqual([0x1000, 0x1004]);
  expect(cpu.getReg(4)).toBe(0x1234);
  threads.close();
});

test("an urgent thread goes before the others and between their turns", async () => {
  const { threads } = await scheduler();
  const turns: number[] = [];
  let due = false;
  const step: Step = (pc) => {
    turns.push(pc);
    if (pc !== 0x3000) return ((due = true), { done: true, value: 0 });
    due = false;
    return { pc, wait: () => (due ? 0 : undefined) };
  };
  for (const pc of [0x1000, 0x1100]) threads.spawnDetached(pc, []);
  expect(threads.spawnUrgent(0x3000, [])).toBeGreaterThan(0);
  await threads.advance(step, nested);
  expect(turns).toEqual([0x3000, 0x1000, 0x3000, 0x1100, 0x3000]);
  threads.close();
});
