import { expect, test } from "vite-plus/test";
import type { HostMethod } from "../../objc/host";
import { installTransactions } from "./transactions";

const BLOCK = 40;
const setup = () => {
  const state = { thread: 1 };
  const methods = new Map<string, HostMethod>(),
    called: number[] = [],
    released: number[] = [];
  const exits: ((thread: number) => Promise<void>)[] = [];
  const transactions = installTransactions({
    hostClass: () => 0,
    method: (className, classMethod, selector, implementation) =>
      methods.set(`${classMethod ? "+" : "-"}[${className} ${selector}]`, implementation),
    retain: (pointer) => pointer,
    release: async () => undefined,
    thread: () => state.thread,
    onThreadExit: (listener) => void exits.push(listener),
    now: () => 0,
    copyBlock: async (block) => block,
    releaseBlock: async (block) => void released.push(block),
    callBlock: async (block) => void called.push(block),
  });
  const send = async (selector: string, ...args: number[]) =>
    methods.get(`+[CATransaction ${selector}]`)?.(0, (index) => args[index] ?? 0);
  const exit = async (thread: number) => {
    for (const listener of exits) await listener(thread);
  };
  return { transactions, send, called, released, state, exit };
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

test("a flush commits what its own thread changed outside a transaction, once none is open", async () => {
  const { transactions, send, called, state } = setup();
  await send("setCompletionBlock:", BLOCK);
  await send("begin");
  await send("flush");
  expect(called).toEqual([]);
  await send("commit");
  state.thread = 2;
  await transactions.flush();
  expect(called).toEqual([]);
  state.thread = 1;
  const animation = transactions.track();
  await transactions.flush();
  expect(called).toEqual([]);
  await animation();
  expect(called).toEqual([BLOCK]);
  await transactions.flush();
  expect(called).toEqual([BLOCK]);
});

test("what a thread left uncommitted goes with it, without its completion blocks", async () => {
  const { send, called, released, state, exit } = setup();
  state.thread = 2;
  await send("setCompletionBlock:", BLOCK);
  await send("setDisableActions:", 1);
  await send("begin");
  await send("setCompletionBlock:", BLOCK + 1);
  await exit(2);
  expect(called).toEqual([]);
  expect(released).toEqual([BLOCK + 1, BLOCK]);
  expect(await send("disableActions")).toBe(0);
  expect(await send("completionBlock")).toBe(0);
});
