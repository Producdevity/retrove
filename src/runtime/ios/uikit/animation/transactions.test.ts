import { expect, test } from "vite-plus/test";
import type { HostMethod } from "../../objc/host";
import { installTransactions } from "./transactions";

const BLOCK = 40;
const setup = () => {
  const methods = new Map<string, HostMethod>(),
    called: number[] = [],
    released: number[] = [];
  const transactions = installTransactions({
    hostClass: () => 0,
    method: (className, classMethod, selector, implementation) =>
      methods.set(`${classMethod ? "+" : "-"}[${className} ${selector}]`, implementation),
    retain: (pointer) => pointer,
    release: async () => undefined,
    thread: () => 1,
    now: () => 0,
    copyBlock: async (block) => block,
    releaseBlock: async (block) => void released.push(block),
    callBlock: async (block) => void called.push(block),
  });
  const send = async (selector: string, ...args: number[]) =>
    methods.get(`+[CATransaction ${selector}]`)?.(0, (index) => args[index] ?? 0);
  return { transactions, send, called, released };
};

test("the completion block waits for the transaction's animations to end", async () => {
  const { transactions, send, called, released } = setup();
  await send("begin");
  await send("setCompletionBlock:", BLOCK);
  const first = transactions.track(),
    second = transactions.track();
  await send("commit");
  expect(called).toEqual([]);
  await first();
  await first();
  expect(called).toEqual([]);
  await second();
  expect(called).toEqual([BLOCK]);
  expect(released).toEqual([BLOCK]);
});

test("a transaction without animations completes when it commits", async () => {
  const { send, called } = setup();
  await send("begin");
  await send("setCompletionBlock:", BLOCK);
  await send("commit");
  expect(called).toEqual([BLOCK]);
});

test("animations in a nested transaction also hold the outer one", async () => {
  const { transactions, send, called } = setup();
  await send("begin");
  await send("setCompletionBlock:", BLOCK);
  await send("begin");
  const inner = transactions.track();
  await send("commit");
  await send("commit");
  expect(called).toEqual([]);
  await inner();
  expect(called).toEqual([BLOCK]);
});
