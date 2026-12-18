import { BLOCK_INVOKE_OFFSET, SUPPORTED_REQUEST_PROTOCOLS } from "../host/constants";
import { pointer } from "../operations/host";
import type { LoadResult } from "../host/install-responses";
import type { FoundationContext } from "../host/types";
import { NSURL_ERROR, ResponseDisposition, SessionClass, TaskState } from "./constants";
import type { HostBlocks } from "./host-block";
import type { Task } from "./types";

const DELEGATE = {
  response: "URLSession:dataTask:didReceiveResponse:completionHandler:",
  data: "URLSession:dataTask:didReceiveData:",
  written: "URLSession:downloadTask:didWriteData:totalBytesWritten:totalBytesExpectedToWrite:",
  finished: "URLSession:downloadTask:didFinishDownloadingToURL:",
  completed: "URLSession:task:didCompleteWithError:",
} as const;
const TEMPORARY_DIRECTORY = "/tmp/";
const WORD_BITS = 32n;
const WORD_MASK = 0xffff_ffffn;
const words = (value: bigint): number[] => [
  Number(value & WORD_MASK),
  Number((value >> WORD_BITS) & WORD_MASK),
];
/** A step returns true to run the next one at once, false to wait for the delegate's completion handler. */
type Step = (task: Task) => Promise<boolean>;

/** Runs a task's transfer through the transport and tells the session's delegate, in order, on the main run loop. */
export class TaskFlow {
  private readonly steps = new Map<Task, Step[]>();
  constructor(
    private readonly ctx: FoundationContext,
    private readonly blocks: HostBlocks,
    private readonly load: (request: number) => Promise<LoadResult>,
    private readonly onFinished: (task: Task) => Promise<void>,
  ) {}

  /** Starts or resumes a task: the transfer begins on the next main loop turn. */
  schedule(task: Task): void {
    if (task.finishing) return;
    this.ctx.state.mainRequests.push(async () => {
      if (!task.started) {
        task.started = true;
        task.loaded = await this.transfer(task);
      }
      await this.proceed(task);
    });
  }
  private async transfer(task: Task): Promise<LoadResult> {
    if (task.resume) return this.failed(task, NSURL_ERROR.CannotDecodeRawData, undefined);
    const url = this.ctx.state.requests.get(task.current);
    const target = url === undefined ? undefined : this.ctx.state.urls.get(url);
    const supported = !!target && SUPPORTED_REQUEST_PROTOCOLS.includes(target.protocol);
    if (!supported) return this.failed(task, NSURL_ERROR.UnsupportedURL, url);
    if (task.kind === SessionClass.Upload) return this.failed(task, NSURL_ERROR.Offline, url);
    const result = await this.load(task.current);
    for (const key of ["data", "response", "error"] as const) {
      const value = result[key];
      if (value) task.owned.push(this.ctx.retain(value));
    }
    return result;
  }
  /** Takes the steps a loaded task still owes its delegate, unless it is suspended meanwhile. */
  private async proceed(task: Task): Promise<void> {
    if (task.state === TaskState.Suspended || task.finishing || !task.loaded) return;
    let pending = this.steps.get(task);
    if (!pending) this.steps.set(task, (pending = this.plan(task, task.loaded)));
    while (pending.length) {
      if (task.cancelled) {
        pending.splice(0, pending.length, this.completion(this.cancelError(task)));
        task.cancelled = false;
      }
      const step = pending.shift();
      if (step && !(await step(task))) return;
    }
  }
  /** Continues a task whose delegate answered a completion handler. */
  private resumeLater(task: Task): void {
    this.ctx.state.mainRequests.push(() => this.proceed(task));
  }
  private failed(task: Task, code: number, url: number | undefined): LoadResult {
    const error = this.ctx.h.offlineError(code, url);
    task.owned.push(error);
    return { error };
  }
  private cancelError(task: Task): number {
    return (
      this.failed(task, NSURL_ERROR.Cancelled, this.ctx.state.requests.get(task.current)).error ?? 0
    );
  }
  private plan(task: Task, result: LoadResult): Step[] {
    if (result.error) return [this.completion(result.error)];
    if (task.handler) return [this.handlerCompletion(result)];
    if (task.kind === SessionClass.Download)
      return [this.progress(result), this.finished(result), this.completion(0)];
    return [this.respond(result), this.receive(result), this.completion(0)];
  }
  private async delegateResponds(task: Task, selector: string): Promise<boolean> {
    const { delegate } = task.session;
    if (!delegate) return false;
    const answer = await this.ctx.send(delegate, "respondsToSelector:", [
      this.ctx.selector(selector),
    ]);
    return !!answer;
  }
  private notify(task: Task, selector: string, args: number[]): Promise<unknown> {
    return this.ctx.send(
      task.session.delegate,
      selector,
      [task.session.pointer, task.pointer, ...args],
      true,
    );
  }
  private async length(pointer: number): Promise<bigint> {
    const value = pointer ? await this.ctx.send(pointer, "length") : 0;
    return typeof value === "bigint" ? value : BigInt(typeof value === "number" ? value : 0);
  }
  private respond(result: LoadResult): Step {
    return async (task) => {
      task.response = result.response ?? 0;
      task.expectedReceive = await this.length(result.data ?? 0);
      if (!(await this.delegateResponds(task, DELEGATE.response))) return true;
      const block = this.blocks.create((args) => {
        if (args(1) === ResponseDisposition.Cancel) task.cancelled = true;
        this.resumeLater(task);
      });
      task.blocks.push(block);
      await this.notify(task, DELEGATE.response, [task.response, block]);
      return false;
    };
  }
  private receive(result: LoadResult): Step {
    return async (task) => {
      const size = await this.length(result.data ?? 0);
      task.received = size;
      if (size) await this.notify(task, DELEGATE.data, [result.data ?? 0]);
      return true;
    };
  }
  private progress(result: LoadResult): Step {
    return async (task) => {
      const size = await this.length(result.data ?? 0);
      task.response = result.response ?? 0;
      task.expectedReceive = size;
      task.received = size;
      await this.notify(task, DELEGATE.written, [...words(size), ...words(size), ...words(size)]);
      return true;
    };
  }
  private async store(task: Task, data: number): Promise<number> {
    const path = this.ctx.string(
      `${TEMPORARY_DIRECTORY}CFNetworkDownload_${task.session.pointer}_${task.id}.tmp`,
    );
    const wrote = await this.ctx.send(data, "writeToFile:atomically:", [path, 1]);
    if (!wrote) return 0;
    const location = await this.ctx.send(this.ctx.h.classPointer("NSURL"), "fileURLWithPath:", [
      path,
    ]);
    return typeof location === "number" ? location : 0;
  }
  private finished(result: LoadResult): Step {
    return async (task) => {
      const location = await this.store(task, result.data ?? 0);
      if (location) {
        await this.notify(task, DELEGATE.finished, [location]);
        const manager = await this.ctx.send(
          this.ctx.h.classPointer("NSFileManager"),
          "defaultManager",
        );
        await this.ctx.send(pointer(manager), "removeItemAtURL:error:", [location, 0]);
      }
      return true;
    };
  }
  private handlerCompletion(result: LoadResult): Step {
    return async (task) => {
      task.response = result.response ?? 0;
      const location =
        task.kind === SessionClass.Download ? await this.store(task, result.data ?? 0) : 0;
      task.received = await this.length(result.data ?? 0);
      const first = task.kind === SessionClass.Download ? location : (result.data ?? 0);
      await this.ctx.callBlock(this.ctx.read(task.handler + BLOCK_INVOKE_OFFSET), [
        task.handler,
        first,
        task.response,
        0,
      ]);
      return this.settle(task, 0);
    };
  }
  private completion(error: number): Step {
    return async (task) => {
      if (error) task.error = error;
      if (task.handler) {
        await this.ctx.callBlock(this.ctx.read(task.handler + BLOCK_INVOKE_OFFSET), [
          task.handler,
          0,
          task.response,
          error,
        ]);
      } else await this.notify(task, DELEGATE.completed, [error]);
      return this.settle(task, error);
    };
  }
  private async settle(task: Task, error: number): Promise<boolean> {
    task.finishing = true;
    task.error = error;
    task.state = TaskState.Completed;
    this.steps.delete(task);
    for (const block of task.blocks.splice(0)) this.blocks.free(block);
    await this.onFinished(task);
    return false;
  }
  /** Ends a task early: its delegate hears NSURLErrorCancelled on the next main loop turn. */
  cancel(task: Task): void {
    if (task.finishing || task.state === TaskState.Completed) return;
    task.state = TaskState.Canceling;
    task.cancelled = true;
    if (!task.started) {
      task.started = true;
      task.loaded = {};
    }
    this.resumeLater(task);
  }
}
