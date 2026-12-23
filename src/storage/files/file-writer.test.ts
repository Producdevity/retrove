import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { FakeDisk, fakeWorker, streamWriter } from "./fake-files";
import type { FileSink, FileWriter } from "./file-writer";
import { CHUNK_BYTES, FileMessage, type FileResponse } from "./protocol";
import { SyncFiles } from "./sync-files";

const PATH = ["folder", "file"];
const NAME = "folder/file";
const bytes = (...chunks: number[][]): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
      controller.close();
    },
  });
async function open(disk: FakeDisk, writer: FileWriter): Promise<FileSink> {
  const folder = await (await disk.root()).getDirectoryHandle("folder");
  const sink = await writer.open(PATH, await folder.getFileHandle("file", { create: true }));
  if (!sink) throw new Error("no sink");
  return sink;
}
async function openLater(disk: FakeDisk, writer: FileWriter): Promise<FileSink> {
  const opening = open(disk, writer);
  await vi.advanceTimersByTimeAsync(100);
  return opening;
}
afterEach(() => {
  vi.useRealTimers();
});

describe.each([
  ["a worker", (disk: FakeDisk) => fakeWorker(disk.root).writer],
  ["createWritable", streamWriter],
])("writing files through %s", (_, create) => {
  it("stores streams and blobs, replaces older contents and reports progress", async () => {
    const disk = new FakeDisk();
    disk.files.set(NAME, new Uint8Array([9, 9, 9, 9, 9, 9, 9]));
    const writer = create(disk);
    expect(await (await open(disk, writer)).write(bytes([1, 2], [], [3, 4, 5]))).toBe(5);
    expect(disk.contents(NAME)).toEqual([1, 2, 3, 4, 5]);
    const progress = vi.fn();
    const blob = new Blob([new Uint8Array([6, 7])]);
    expect(await (await open(disk, writer)).write(blob, { progress })).toBe(2);
    expect(disk.contents(NAME)).toEqual([6, 7]);
    expect(progress).toHaveBeenLastCalledWith(2);
    expect(disk.locks.size).toBe(0);
  });
  it("stores empty files", async () => {
    const disk = new FakeDisk();
    const writer = create(disk);
    expect(await (await open(disk, writer)).write(bytes())).toBe(0);
    expect(await (await open(disk, writer)).write(new Blob([]))).toBe(0);
  });
  it.each([
    ["a stream", () => bytes([1, 2, 3])],
    ["a blob", () => new Blob([new Uint8Array([1, 2, 3])])],
  ])("names a full disk for %s and lets go of the file", async (_kind, source) => {
    const disk = new FakeDisk();
    disk.quota = 2;
    const failure = (await open(disk, create(disk))).write(source());
    await expect(failure).rejects.toBeInstanceOf(DOMException);
    await expect(failure).rejects.toMatchObject({ name: "QuotaExceededError" });
    expect(disk.locks.size).toBe(0);
  });
  it("stops a stream and cancels its source with the reason of the signal", async () => {
    const disk = new FakeDisk();
    const controller = new AbortController();
    const cancel = vi.fn();
    const source = new ReadableStream<Uint8Array>({
      start: (stream) => stream.enqueue(new Uint8Array([1])),
      cancel,
    });
    const reason = new DOMException("closed", "AbortError");
    const writing = (await open(disk, create(disk))).write(source, { signal: controller.signal });
    setTimeout(() => controller.abort(reason), 5);
    await expect(writing).rejects.toBe(reason);
    expect(cancel).toHaveBeenCalledWith(reason);
    expect(disk.locks.size).toBe(0);
  });
  it("does not start when it was stopped before", async () => {
    const disk = new FakeDisk();
    const writer = create(disk);
    const signal = AbortSignal.abort();
    for (const source of [bytes([1]), new Blob(["1"])])
      await expect((await open(disk, writer)).write(source, { signal })).rejects.toMatchObject({
        name: "AbortError",
      });
    expect(disk.contents(NAME)).toEqual([]);
    expect(disk.locks.size).toBe(0);
  });
  it("passes on the error of the source and never fills the file before it", async () => {
    const disk = new FakeDisk();
    const damaged = new Error("Invalid ZIP size or CRC");
    let sent = false;
    const source = new ReadableStream<Uint8Array>({
      pull(stream) {
        if (sent) stream.error(damaged);
        else stream.enqueue(new Uint8Array([1, 2, 3]));
        sent = true;
      },
    });
    await expect((await open(disk, create(disk))).write(source)).rejects.toBe(damaged);
    expect(disk.contents(NAME)).toEqual([]);
    expect(disk.locks.size).toBe(0);
  });
  it("lets go of a file that is given up", async () => {
    const disk = new FakeDisk();
    await (await open(disk, create(disk))).discard();
    expect(disk.locks.size).toBe(0);
  });
});

describe("the file worker", () => {
  it("carries on after short writes and flushes before closing", async () => {
    const disk = new FakeDisk();
    disk.maxWrite = 2;
    await (await open(disk, fakeWorker(disk.root).writer)).write(bytes([1, 2, 3, 4, 5]));
    expect(disk.contents(NAME)).toEqual([1, 2, 3, 4, 5]);
    expect([disk.sizes, disk.flushes]).toEqual([[2, 2, 1], 1]);
  });
  it("fails when the disk takes nothing more", async () => {
    const disk = new FakeDisk();
    disk.maxWrite = 0;
    const writing = (await open(disk, fakeWorker(disk.root).writer)).write(new Blob(["abc"]));
    await expect(writing).rejects.toThrow("stopped storing at 0 bytes");
    expect(disk.locks.size).toBe(0);
  });
  it("sends small chunks together, splits large ones and leaves them to their owner", async () => {
    const disk = new FakeDisk();
    const large = new Uint8Array(CHUNK_BYTES + 3).fill(7);
    const small = Array.from({ length: 50 }, () => new Uint8Array([1, 2]));
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of [...small, large]) controller.enqueue(chunk);
        controller.close();
      },
    });
    const total = await (await open(disk, fakeWorker(disk.root).writer)).write(source);
    expect(total).toBe(100 + CHUNK_BYTES + 3);
    expect(disk.sizes).toEqual([CHUNK_BYTES, 103]);
    expect(large).toHaveLength(CHUNK_BYTES + 3);
  });
  it("stops in the middle of a blob", async () => {
    const disk = new FakeDisk();
    const controller = new AbortController();
    const blob = new Blob([new Uint8Array(CHUNK_BYTES * 3)]);
    const writing = (await open(disk, fakeWorker(disk.root).writer)).write(blob, {
      signal: controller.signal,
      progress: () => controller.abort(),
    });
    await expect(writing).rejects.toMatchObject({ name: "AbortError" });
    expect(disk.locks.size).toBe(0);
  });
  it("writes several files at once with one worker", async () => {
    const disk = new FakeDisk();
    const { state, writer } = fakeWorker(disk.root);
    const folder = await disk.root();
    await Promise.all(
      [1, 2, 3].map(async (value) => {
        const name = `file${value}`;
        const sink = await writer.open([name], await folder.getFileHandle(name, { create: true }));
        await sink?.write(bytes([value], [value]));
      }),
    );
    expect([1, 2, 3].map((value) => disk.contents(`file${value}`))).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    expect(state.started).toBe(1);
  });
  it("gives way to createWritable when it has no sync access handles", async () => {
    const disk = new FakeDisk();
    const { state, writer } = fakeWorker(disk.root, false);
    await (await open(disk, writer)).write(bytes([1]));
    await (await open(disk, writer)).write(bytes([1, 2]));
    expect(disk.contents(NAME)).toEqual([1, 2]);
    expect([disk.streams, state.started, state.terminated]).toEqual([2, 1, 1]);
  });
  it("fails open files when it stops, and starts again for the next", async () => {
    const disk = new FakeDisk();
    const { state, writer } = fakeWorker(disk.root);
    const cancel = vi.fn();
    const waiting = (await open(disk, writer)).write(new ReadableStream({ cancel }));
    setTimeout(() => state.stop("crashed"));
    await expect(waiting).rejects.toThrow("crashed");
    expect(cancel).toHaveBeenCalledOnce();
    disk.locks.clear();
    await (await open(disk, writer)).write(bytes([1]));
    expect(state.started).toBe(2);
  });
});
describe.each([
  ["Chrome", false],
  ["Safari", true],
])("a file that is locked in %s", (_browser, safari) => {
  it.each([
    ["the worker", (disk: FakeDisk) => fakeWorker(disk.root).writer],
    ["createWritable", streamWriter],
  ])("is waited for by %s, and left alone when it stays so", async (_, create) => {
    vi.useFakeTimers();
    const disk = Object.assign(new FakeDisk(), { safari });
    const writer = create(disk);
    disk.files.set(NAME, new Uint8Array([1, 2]));
    disk.locks.add(NAME);
    const failed = expect(open(disk, writer)).rejects.toMatchObject({
      name: "NoModificationAllowedError",
    });
    await vi.runAllTimersAsync();
    await failed;
    expect(disk.contents(NAME)).toEqual([1, 2]);
    setTimeout(() => disk.locks.delete(NAME), 250);
    const opened = open(disk, writer);
    await vi.runAllTimersAsync();
    await expect(opened).resolves.toBeDefined();
  });
});

describe("a worker that does not start", () => {
  const LIMIT = 5_000;
  const LATER = 60_000;
  async function through(disk: FakeDisk, writer: FileWriter): Promise<void> {
    const writing = open(disk, writer).then((sink) => sink.write(bytes([1])));
    await vi.advanceTimersByTimeAsync(LIMIT);
    await writing;
  }
  it("is given up after a few seconds, and does no harm when it answers late", async () => {
    vi.useFakeTimers();
    const disk = new FakeDisk();
    const { state, writer } = fakeWorker(disk.root);
    state.answers = false;
    await through(disk, writer);
    expect([disk.streams, state.terminated]).toEqual([1, 1]);
    state.ready();
    await vi.runAllTimersAsync();
    await through(disk, writer);
    expect([disk.streams, state.started]).toEqual([2, 1]);
  });
  it("is tried again later, but not for every write", async () => {
    vi.useFakeTimers();
    const disk = new FakeDisk();
    const { state, writer } = fakeWorker(disk.root);
    state.answers = false;
    const first = through(disk, writer);
    await vi.advanceTimersByTimeAsync(1);
    const { stop, ready } = state;
    stop("not found");
    await first;
    await through(disk, writer);
    expect([disk.streams, state.started]).toEqual([2, 1]);
    state.answers = true;
    await vi.advanceTimersByTimeAsync(LATER);
    const sink = await openLater(disk, writer);
    // Nothing the first worker still says may touch the second.
    stop("again");
    ready();
    const writing = sink.write(bytes([1, 2, 3]));
    await vi.runAllTimersAsync();
    expect(await writing).toBe(3);
    expect([disk.streams, state.started]).toEqual([2, 2]);
  });
  it("is not tried again in a browser that cannot use it", async () => {
    vi.useFakeTimers();
    const disk = new FakeDisk();
    const { state, writer } = fakeWorker(disk.root, false);
    await through(disk, writer);
    await vi.advanceTimersByTimeAsync(LATER);
    await through(disk, writer);
    expect([disk.streams, state.started]).toEqual([2, 1]);
  });
});
it("fails when a blob gives nothing before its end", async () => {
  const disk = new FakeDisk();
  disk.files.set("file", new Uint8Array());
  const replies: FileResponse[] = [];
  const files = new SyncFiles(disk.root, (reply) => replies.push(reply));
  const blob = Object.assign(new Blob(["abc"]), { slice: () => new Blob([]) });
  await files.receive({ type: FileMessage.Open, id: 1, path: ["file"] });
  await files.receive({ type: FileMessage.Blob, id: 1, blob });
  expect(replies.at(-1)).toMatchObject({
    type: FileMessage.Failed,
    error: { message: "The file ended at 0 of 3 bytes." },
  });
  expect(disk.locks.size).toBe(0);
});
it("offers nothing where files cannot be written at all", async () => {
  expect(await streamWriter().open(PATH, {})).toBeUndefined();
});
