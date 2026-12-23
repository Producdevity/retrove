import { expect, test } from "vite-plus/test";
import type { MediaFixture } from "../../../../../tests/objc/media-fixture.mjs";
import { code, guestMedia, secondsAt, time, timeOf } from "../testing/test-host";

const NONE = [0, 0, 0, 0, 0, 0];
const SORTED = "_CMBufferQueueGetCallbacksForSampleBuffersSortedByOutputPTS";
const UNSORTED = "_CMBufferQueueGetCallbacksForUnsortedSampleBuffers";
const Condition = { Less: 1, GreaterOrEqual: 4, Minimum: 5, Ready: 7, End: 8, Reset: 9, Over: 11 };

/** One sample of a tenth of a second, `size` bytes long. */
async function sample(x: MediaFixture, tenths: number, ready = 1, size = 5): Promise<number> {
  const format = await x.create("_CMFormatDescriptionCreate", 0, code("vide"), code("avc1"), 0);
  const timing = x.words(...time(1, 10), ...time(tenths, 10), ...NONE);
  const sizes = x.words(size);
  return x.create("_CMSampleBufferCreate", 0, 0, ready, 0, 0, format, 1, 1, timing, 1, sizes);
}
const queue = async (x: MediaFixture, callbacks = SORTED, capacity = 0) =>
  x.create("_CMBufferQueueCreate", 0, capacity, await x.f(callbacks));

test("sample buffers are queued by output time and leave with the queue's reference", async (t) => {
  const x = await guestMedia(t),
    q = await queue(x),
    buffers = [await sample(x, 30), await sample(x, 10), await sample(x, 20, 1, 7)] as const;
  expect(await x.f("_CMBufferQueueIsEmpty", q)).toBe(1);
  expect(await timeOf(x, "_CMBufferQueueGetEndPresentationTimeStamp", q)).toBe(undefined);
  for (const buffer of buffers) expect(await x.status("_CMBufferQueueEnqueue", q, buffer)).toBe(0);
  expect(await x.f("_CMBufferQueueGetBufferCount", q)).toBe(3);
  expect(await x.f("_CMBufferQueueGetTotalSize", q)).toBe(17);
  expect(await timeOf(x, "_CMBufferQueueGetDuration", q)).toBeCloseTo(0.3);
  expect(await timeOf(x, "_CMBufferQueueGetFirstPresentationTimeStamp", q)).toBe(1);
  expect(await timeOf(x, "_CMBufferQueueGetMinPresentationTimeStamp", q)).toBe(1);
  expect(await timeOf(x, "_CMBufferQueueGetMaxPresentationTimeStamp", q)).toBe(3);
  expect(await timeOf(x, "_CMBufferQueueGetEndPresentationTimeStamp", q)).toBeCloseTo(3.1);
  expect(await timeOf(x, "_CMBufferQueueGetFirstDecodeTimeStamp", q)).toBe(undefined);
  expect(await x.f("_CMBufferQueueGetHead", q)).toBe(buffers[1]);
  expect(x.retains(buffers[1])).toBe(2);
  expect(await x.f("_CMBufferQueueDequeueAndRetain", q)).toBe(buffers[1]);
  expect(x.retains(buffers[1])).toBe(2);
  expect(await x.f("_CMBufferQueueDequeueAndRetain", q)).toBe(buffers[2]);
  await x.release(q);
  expect(x.retains(buffers[0])).toBe(1);
  expect(await x.f("_CFGetTypeID", await queue(x))).toBe(await x.f("_CMBufferQueueGetTypeID"));
});

test("limits, end of data, validation and reset", async (t) => {
  const x = await guestMedia(t),
    q = await queue(x, UNSORTED, 2),
    [late, early, third] = [await sample(x, 30), await sample(x, 10), await sample(x, 5)];
  const enqueue = (buffer: number) => x.status("_CMBufferQueueEnqueue", q, buffer);
  expect(await enqueue(late)).toBe(0);
  expect(await enqueue(early)).toBe(0);
  expect(await x.f("_CMBufferQueueGetHead", q)).toBe(late);
  expect(await enqueue(third)).toBe(-12764);
  expect(x.retains(third)).toBe(1);
  await x.f("_CMBufferQueueMarkEndOfData", q);
  expect(await enqueue(third)).toBe(-12763);
  expect(await x.f("_CMBufferQueueContainsEndOfData", q)).toBe(1);
  expect(await x.f("_CMBufferQueueIsAtEndOfData", q)).toBe(0);
  const seen: number[][] = [];
  const note = x.callback((...args) => {
    seen.push(args.slice(0, 2));
    return args[0] === late ? 44 : 0;
  });
  expect(await x.status("_CMBufferQueueCallForEachBuffer", q, note, 7)).toBe(44);
  expect(await x.status("_CMBufferQueueResetWithCallback", q, note, 8)).toBe(0);
  expect(seen).toEqual([
    [late, 7],
    [late, 8],
    [early, 8],
  ]);
  expect(x.retains(early)).toBe(1);
  expect(await x.f("_CMBufferQueueContainsEndOfData", q)).toBe(0);
  const refuse = x.callback((from, buffer, refcon) =>
    from === q && buffer === third && refcon === 9 ? -5 : 0,
  );
  expect(await x.status("_CMBufferQueueSetValidationCallback", q, refuse, 9)).toBe(0);
  expect(await enqueue(third)).toBe(-5);
  expect(x.retains(third)).toBe(1);
  expect(await enqueue(late)).toBe(0);
  expect(await x.status("_CMBufferQueueEnqueue", q, 0)).toBe(-12761);
  expect(
    await x.create("_CMBufferQueueCreate", 0, 0, x.words(...new Array<number>(9).fill(0))),
  ).toBe(-12762);
  expect(await x.create("_CMBufferQueueCreate", 0, 0, 0)).toBe(-12761);
});

test("triggers run when their condition starts to hold", async (t) => {
  const x = await guestMedia(t),
    q = await queue(x),
    calls: number[] = [],
    refused: number[] = [];
  const extra = await sample(x, 50);
  const fired = x.callback(async (refcon) => {
    calls.push(refcon ?? 0);
    refused.push(await x.status("_CMBufferQueueEnqueue", q, extra));
    return 0;
  });
  const drain = async () => calls.splice(0);
  const install = (condition: number, threshold = NONE) =>
    x.create("_CMBufferQueueInstallTrigger", q, fired, condition, condition, ...threshold);
  const filled = await install(Condition.GreaterOrEqual, time(2, 10));
  expect(await drain()).toEqual([]);
  await install(Condition.Less, time(2, 10));
  expect(await drain()).toEqual([Condition.Less]);
  await install(Condition.Minimum);
  await install(Condition.End);
  await install(Condition.Reset);
  const counted = "_CMBufferQueueInstallTriggerWithIntegerThreshold",
    over = await x.create(counted, q, fired, Condition.Over, Condition.Over, 1);
  await x.f("_CMBufferQueueEnqueue", q, await sample(x, 10));
  expect(await drain()).toEqual([Condition.Minimum]);
  expect(await x.f("_CMBufferQueueTestTrigger", q, filled)).toBe(0);
  await x.f("_CMBufferQueueEnqueue", q, await sample(x, 20));
  expect(await drain()).toEqual([Condition.GreaterOrEqual, Condition.Over]);
  expect(await x.f("_CMBufferQueueTestTrigger", q, filled)).toBe(1);
  expect(await x.f("_CMBufferQueueTestTrigger", q, over)).toBe(1);
  await x.f("_CMBufferQueueDequeueAndRetain", q);
  expect(await drain()).toEqual([Condition.Less, Condition.Minimum]);
  await x.f("_CMBufferQueueMarkEndOfData", q);
  expect(await drain()).toEqual([]);
  await x.f("_CMBufferQueueDequeueAndRetain", q);
  expect(await drain()).toEqual([Condition.Minimum, Condition.End]);
  await x.f("_CMBufferQueueReset", q);
  expect(await drain()).toEqual([Condition.Reset]);
  expect(new Set(refused)).toEqual(new Set([-12766]));
  expect(await x.status("_CMBufferQueueRemoveTrigger", q, over)).toBe(0);
  expect(await x.status("_CMBufferQueueRemoveTrigger", q, over)).toBe(-12768);
  expect(await install(Condition.Over)).toBe(-12767);
  expect(await install(Condition.Less)).toBe(-12765);
  expect(await install(77)).toBe(-12767);
});

test("a trigger stays armed when the queue changes while the callback of another waits", async (t) => {
  let thread = 1;
  const threads = {
    funcs: { _pthread_self: () => thread, _pthread_main_np: () => Number(thread === 1) },
    onExit: () => undefined,
  };
  const x = await guestMedia(t, { threads }),
    q = await queue(x),
    counted = "_CMBufferQueueInstallTriggerWithIntegerThreshold";
  let answer: (value: number) => void = () => undefined,
    calls = 0;
  const waiting = new Promise<number>((resolve) => (answer = resolve)),
    slow = x.callback(() => waiting),
    quick = x.callback(() => ++calls);
  await x.create(counted, q, slow, 0, Condition.Over, 0);
  await x.create(counted, q, quick, 0, Condition.Over, 0);
  const first = x.f("_CMBufferQueueEnqueue", q, await sample(x, 10));
  await new Promise((resolve) => setTimeout(resolve));
  thread = 2;
  const second = x.f("_CMBufferQueueDequeueAndRetain", q);
  answer(0);
  await first;
  expect(await second).toBeGreaterThan(0);
  await x.f("_CMBufferQueueEnqueue", q, await sample(x, 20));
  expect(calls).toBe(2);
});

test("a buffer that is taken out during a callback for each is not shown", async (t) => {
  const x = await guestMedia(t),
    q = await queue(x),
    [first, second] = [await sample(x, 10), await sample(x, 20)],
    seen: (number | undefined)[] = [];
  for (const buffer of [first, second]) await x.f("_CMBufferQueueEnqueue", q, buffer);
  const show = x.callback(async (buffer) => {
    seen.push(buffer);
    for (let left = 2; left; left--) await x.f("_CMBufferQueueDequeueAndRetain", q);
    return 0;
  });
  expect(await x.status("_CMBufferQueueCallForEachBuffer", q, show, 0)).toBe(0);
  expect(seen).toEqual([first]);
});

test("a buffer that becomes ready at the head sets off the trigger", async (t) => {
  const x = await guestMedia(t),
    q = await queue(x),
    buffer = await sample(x, 10, 0);
  let calls = 0;
  const fired = x.callback(() => {
    calls++;
    return 0;
  });
  await x.create("_CMBufferQueueInstallTrigger", q, fired, 0, Condition.Ready, ...NONE);
  await x.f("_CMBufferQueueEnqueue", q, buffer);
  expect(await x.f("_CMBufferQueueDequeueIfDataReadyAndRetain", q)).toBe(0);
  expect(calls).toBe(0);
  await x.f("_CMSampleBufferSetDataReady", buffer);
  expect(calls).toBe(1);
  expect(await x.f("_CMBufferQueueDequeueIfDataReadyAndRetain", q)).toBe(buffer);
  await x.release(q);
  await x.f("_CMSampleBufferSetDataReady", await sample(x, 11, 0));
  expect(calls).toBe(1);
});

test("an app's own callbacks describe its buffers", async (t) => {
  const x = await guestMedia(t),
    values = new Map<number, number>();
  const answer = (offset: number) =>
    x.callback((result = 0, buffer = 0, refcon = 0) => {
      time((values.get(buffer) ?? 0) + offset + refcon, 1).forEach((word, index) =>
        x.write(result + index * 4, word),
      );
      return result;
    });
  const compare = x.callback(
      (left = 0, right = 0) => (values.get(left) ?? 0) - (values.get(right) ?? 0),
    ),
    ready = x.callback((buffer = 0) => (values.get(buffer) === 1 ? 0xffff_ff00 : 1));
  const table = x.words(0, 100, answer(1), answer(2), answer(3), ready, compare, 0),
    q = await x.create("_CMBufferQueueCreate", 0, 0, table);
  for (const value of [3, 1, 2]) {
    const buffer = await x.send(x.cls("NSObject"), "new");
    values.set(buffer, value);
    expect(await x.status("_CMBufferQueueEnqueue", q, buffer)).toBe(0);
  }
  expect(values.get(await x.f("_CMBufferQueueGetHead", q))).toBe(1);
  expect(await timeOf(x, "_CMBufferQueueGetFirstDecodeTimeStamp", q)).toBe(102);
  expect(await timeOf(x, "_CMBufferQueueGetMinDecodeTimeStamp", q)).toBe(102);
  expect(await timeOf(x, "_CMBufferQueueGetFirstPresentationTimeStamp", q)).toBe(103);
  expect(await timeOf(x, "_CMBufferQueueGetDuration", q)).toBe(315);
  expect(await x.f("_CMBufferQueueGetTotalSize", q)).toBe(0);
  expect(await x.f("_CMBufferQueueDequeueIfDataReadyAndRetain", q)).toBe(0);
});

test("an app can call the sample buffer callbacks itself", async (t) => {
  const x = await guestMedia(t),
    [version, refcon, decode, presentation, , , compare] = x.readWords(await x.f(SORTED), 9);
  expect([version, refcon]).toEqual([1, 0]);
  expect(decode && compare).toBeTruthy();
  expect(await x.f(SORTED)).toBe(await x.f(SORTED));
  expect(x.readWords(await x.f(UNSORTED), 9)[6]).toBe(0);
  expect(presentation).toBeTruthy();
  expect(secondsAt(x, x.words(...time(-3, 2)))).toBe(-1.5);
});

test("a simple queue holds a fixed number of pointers", async (t) => {
  const x = await guestMedia(t),
    q = await x.create("_CMSimpleQueueCreate", 0, 2),
    call = (name: string, ...args: number[]) => x.status(`_CMSimpleQueue${name}`, q, ...args);
  expect(await call("Dequeue")).toBe(0);
  expect(await call("Enqueue", 11)).toBe(0);
  expect(await call("Enqueue", 12)).toBe(0);
  expect(await call("Enqueue", 13)).toBe(-12773);
  expect(await call("Enqueue", 0)).toBe(-12771);
  expect([await call("GetHead"), await call("GetCount"), await call("GetCapacity")]).toEqual([
    11, 2, 2,
  ]);
  expect([await call("Dequeue"), await call("Dequeue"), await call("Dequeue")]).toEqual([
    11, 12, 0,
  ]);
  await call("Enqueue", 14);
  expect(await call("Reset")).toBe(0);
  expect(await call("GetCount")).toBe(0);
  expect(await x.create("_CMSimpleQueueCreate", 0, -1)).toBe(-12772);
  expect(await x.create("_CMSimpleQueueCreate", 0, 0)).toBe(-12771);
  expect(await x.create("_CMSimpleQueueCreate", x.constant("kCFAllocatorNull"), 1)).toBe(-12770);
  expect(await x.f("_CFGetTypeID", q)).toBe(await x.f("_CMSimpleQueueGetTypeID"));
});
