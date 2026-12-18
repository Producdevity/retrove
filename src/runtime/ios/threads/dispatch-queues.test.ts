import { expect, test } from "vite-plus/test";
import {
  DispatchQueue,
  ExecutingQueues,
  QueueKind,
  type Launch,
  type Work,
} from "./dispatch-queues";

interface Started {
  readonly work: Work;
  readonly finished: () => void;
}
function queue(serial: boolean, kind: QueueKind = QueueKind.Custom) {
  const started: Started[] = [];
  const launch: Launch = (_queue, work, finished) => {
    started.push({ work, finished });
  };
  const subject = new DispatchQueue(1, kind, 0, serial, launch);
  const work = (fn: number, barrier = false): Work => ({ fn, args: [], barrier });
  const fns = () => started.map((entry) => entry.work.fn);
  return { subject, started, work, fns };
}

test("a serial queue starts the next work only when the previous finished, in order", () => {
  const { subject, started, work, fns } = queue(true);
  for (const fn of [1, 2, 3]) subject.submit(work(fn));
  expect(fns()).toEqual([1]);
  started[0]?.finished();
  expect(fns()).toEqual([1, 2]);
  started[0]?.finished();
  started[1]?.finished();
  expect(fns()).toEqual([1, 2, 3]);
});

test("finishing work twice does not free a second slot", () => {
  const { subject, started, work, fns } = queue(true);
  subject.submit(work(1));
  subject.submit(work(2));
  subject.submit(work(3));
  started[0]?.finished();
  started[0]?.finished();
  expect(fns()).toEqual([1, 2]);
});

test("a concurrent queue starts everything at once, but a barrier runs alone", () => {
  const { subject, started, work, fns } = queue(false);
  subject.submit(work(1));
  subject.submit(work(2));
  subject.submit(work(3, true));
  subject.submit(work(4));
  expect(fns()).toEqual([1, 2]);
  started[0]?.finished();
  expect(fns()).toEqual([1, 2]);
  started[1]?.finished();
  expect(fns()).toEqual([1, 2, 3]);
  started[2]?.finished();
  expect(fns()).toEqual([1, 2, 3, 4]);
});

test("barriers behave like plain work on global queues", () => {
  const { subject, work, fns } = queue(false, QueueKind.Global);
  subject.submit(work(1));
  subject.submit(work(2, true));
  subject.submit(work(3));
  expect(fns()).toEqual([1, 2, 3]);
});

test("a suspended queue holds its work until it is resumed as often as suspended", () => {
  const { subject, work, fns } = queue(true);
  subject.suspend();
  subject.suspend();
  subject.submit(work(1));
  expect(fns()).toEqual([]);
  subject.resume();
  expect(fns()).toEqual([]);
  subject.resume();
  expect(fns()).toEqual([1]);
  expect(() => subject.resume()).toThrow("Over-resume");
});

test("synchronous calls can start inline only on an idle queue", () => {
  const { subject, started, work } = queue(true);
  expect(subject.canStart(false)).toBe(true);
  subject.beginInline(false);
  expect(subject.canStart(false)).toBe(false);
  subject.submit(work(1));
  expect(started).toHaveLength(0);
  subject.endInline();
  expect(started).toHaveLength(1);
});

test("a concurrent queue admits plain inline calls beside each other but a barrier waits", () => {
  const { subject } = queue(false);
  subject.beginInline(false);
  expect(subject.canStart(false)).toBe(true);
  expect(subject.canStart(true)).toBe(false);
  subject.endInline();
  expect(subject.canStart(true)).toBe(true);
});

test("the executing stack finds a queue through its target chain", () => {
  const launch: Launch = () => undefined;
  const root = new DispatchQueue(1, QueueKind.Global, 0, false, launch);
  const inner = new DispatchQueue(2, QueueKind.Custom, 0, true, launch);
  const outer = new DispatchQueue(3, QueueKind.Custom, 0, true, launch);
  inner.target = root;
  outer.target = inner;
  const stack = new ExecutingQueues();
  stack.push(7, outer);
  expect(stack.isRunning(7, inner)).toBe(true);
  expect(stack.isRunning(7, root)).toBe(true);
  expect(stack.isRunning(8, inner)).toBe(false);
  expect(stack.top(7)).toBe(outer);
  expect(stack.pop(7)).toBe(outer);
  expect(stack.isRunning(7, inner)).toBe(false);
});
